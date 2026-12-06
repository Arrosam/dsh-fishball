# Single sidebar URL — plan

> **一句话说明（给 owner）**
> 1. 方案：侧边栏的 Fishball 只保留一个地址「Quick access URL」；只要填了，主 DSH 不管从哪个地址打开都直接打开它。「Exposed URL」删掉。
> 2. 原因：今天主 DSH 偏偏忽略它自己托管的那个 Fishball 的地址；两个地址设置也让人分不清。
> 3. 登录：用你现有的固定 token，直接写进地址：`https://fb.areel.org/?token=…`。fb.areel.org 在框里收下 token，存一份「分区 cookie」（只给内嵌用，和平时浏览器的 cookie 分开），再跳到不带 token 的地址。一次性票据整套删掉。
> 4. 代价（你已接受）：这个地址会发给 Fishball 连着的每个 DSH，拿到它的人就能以你的身份进 Fishball；泄露了就换 token 再重填。
> 5. 新增「在新窗口打开」按钮：Safari 不支持分区 cookie，就点它；以后接 ChatGPT 这类不让嵌入的网站也用它。
> 6. 你要做的：升级后填好 Quick access URL；换上 fb.areel.org 新的 nginx/follower 配置并把 Cloudflare 限速调到每分钟 30 次。主 DSH 的端口等设置是你自己的事，Fishball 只是插件，不管。

Branch `design/single-sidebar-url` from `staging` 44629d81. Design only: no code in this step.
Architecture, the edge requirements and the cookie-jar comparison: [ARCHITECTURE.md](ARCHITECTURE.md).

## Owner decisions (binding)

- m07312: "主 DSH 对自己托管的这个 Fishball 会忽略它，这才是要解决的问题。……即便是本地子实例，只要是设置了公网地址，也要走公网。"
- 2026-12-07 (S1): "不能再存一套 cookie 用于打开 fishball 吗？……自然是能多保存一套 cookie 最好" → a partitioned cookie jar (CHIPS).
- 2026-12-07 round 3: Q0 "登录用固定的 token，用户自己为自己的安全负责"; Q7 yes; Q8 "这是我自己要做的设置，不是 fishball
  要管的事，Fishball 只是个插件，不要管太多".

What that means here:

1. Fishball keeps **one** address setting: **Quick access URL** (`fishball-core` `quickAccessUrl`, sent with
   `set_access_url` to every connected DSH, the parent included — core already does this).
2. The main DSH **honours it** for the hosted Fishball's sidebar entry (today `quick-access.js:86` drops it).
3. When a URL is set, the hosted entry frames it on **every** main page name, loopback included (today a loopback page
   always uses the one-time admission: `client.shell.js:685`).
4. Sign-in: the owner may put the fixed public token in that URL (`https://fb.areel.org/?token=<owner token>`). The edge
   redeems it inside the frame into a partitioned cookie and redirects to the token-free page. No ticket on the public
   path, no new route, no Fishball code that knows about tokens.
5. **Exposed URL** (`exposure.url`, `set_page_url`, its card, delivery state and route) goes away.
6. An **Open in new window** button for URL-framed rows (Safari, external sites).
7. Out of scope: how the owner runs or reaches the main DSH (its port, relays, tunnels). Fishball is only a plugin.

## Behaviour matrix

"URL" = the connector's Override URL for that token entry ▸ else the agent's Quick access URL offer ▸ else none.
"Loopback page" = the main DSH page's own `location.hostname` is `127.0.0.1`, `localhost` or `[::1]`.

| # | Entry | URL | Main DSH page | Sidebar row | Frame | Change |
|---|---|---|---|---|---|---|
| H1 | hosted (current hosted entry) | set | **any** | the fixed **Fishball** row | **trusted frame** (no sandbox, not credentialless) of URL`#view=chat&lang=…`; with `?token=` the edge signs the frame in (partitioned cookie, 303 to `/`); header has **Open in new window** | **NEW** on loopback pages (was admission); source is the Quick access URL instead of Exposed URL |
| H3 | hosted | none | loopback | Fishball row | one-time loopback admission; no Open in new window | unchanged |
| H4 | hosted | none | non-loopback | Fishball row | "Open DSH at 127.0.0.1 to use Fishball" (hostname-refused), no frame | unchanged |
| H5 | hosted | any | any | hidden when the token entry has `sidebar: false` (Open Fishball still works) | as H1–H4 | unchanged |
| H6 | hosted | any | any | child not ready → state + Retry link, no frame | — | unchanged |
| A1 | added agent (not hosted) | set, agent connected | any | its own quick access row | sandboxed (`allow-scripts`) **credentialless** frame; message instead on browsers without credentialless; header has **Open in new window** | button new |
| A2 | added agent | none, or offline | any | no row | — | unchanged |
| A3 | hosted Fishball, seen by a **non-parent** DSH it connects to | set | any | that DSH shows it as A1: sandboxed, cannot keep a session (it does receive the token: Q0) | — | unchanged |
| O1 | older hosted entry (not `currentHosted`) | its own offer | any | its offer is ignored for the Fishball row | — | unchanged rule (now applied to the access offer) |

(H2 of round 2 is merged into H1.) H1 on Safari (no partitioned cookies): the frame shows the 15 s recovery; the header's
Open in new window loads the same URL top-level, which signs in first-party. A URL without `?token=` is framed as is and
works only where the browser already holds that jar's cookie (Q6).

Only one sidebar row for the hosted agent (`effective()` keeps excluding hosted). A URL change applies live (snapshot →
new frame), no restart of the main DSH. The `--trusted-host` derived from it needs a **Fishball restart** (the existing
"Restart needed" bar).

## Removed

- Core: setting `exposure.url`; `src/exposure/url.js`; route `GET api/fishball/exposure` and its delivery
  state; the `pageUrl` offer, `parentPageUrl()`, `MCP.tools.setPageUrl`; the Exposed URL card; kit rule
  `exposedUrl`; kit copy `fb.card.exposure`, `fb.exposedUrl`, `w.fromFishball`, `w.exposedFrom`, `w.sentTo` (if unused elsewhere).
- Connector: MCP tool `set_page_url` (K1 schema + the test-helpers mirror); `parseExposedUrl`,
  `EXPOSED_URL`, the `page` offer store, `setPageUrl`; `SIDEBAR_SOURCE.exposed` and its
  `QUICK_ACCESS_SOURCE` row; the settings-state field `exposedUrl`; the UI's loopback test in `remoteFrameUrl` and
  `CHILD_UI.loopbackHostnames` (no other reader).
- Instance: the Exposed URL rule restatement (`EXPOSURE.url`), replaced by "any http(s) URL without credentials".
- Round 2 design dropped: the public ticket admission (rebasing the admit answer onto the URL, the follower's ticket
  path, Host-from-audience, its tests and spikes); every main-DSH port / relay topic.
- Kept on purpose: the Test button (moves onto the Quick access URL row), the `child-exposure` channel, its wire
  field `exposedUrl` and `exposure.json` (internal names; renaming would need a file migration).

## Migration (no compatibility layer)

- No alias, no automatic copy. Precedent: the owner's "destructive upgrade, no compatibility layer"
  (commit 31d648f3). A stored `exposure.url` is inert: DSH 0.2.2-rc.3 schemastery keeps unknown keys
  (checked: `Schema.object({quickAccessUrl})({…, exposure:{url}})` passes `exposure` through), nothing reads it.
- `set_page_url`: a new connector no longer lists it; an old Fishball's offer is an optional capability
  (`offer.js:28`) and is never called. A new Fishball with an old connector: the hosted row stays on
  admission (no worse than today). The bundle ships both sides together.
- `exposure.json` from an older run: read as before; the child re-reports at every attach, now from `quickAccessUrl`.
- The owner enters the value once during rollout (step 5). Release note: "Exposed URL is merged into Quick access URL;
  re-enter it there."

## Files and line estimates (net code shrinks)

| Package | File | Change | Δ lines |
|---|---|---|---|
| core | `src/exposure/url.js` | delete | −33 |
| core | `src/exposure/routes.js` | keep only the Test route; inline http(s) check; probe without query/fragment | −19 |
| core | `src/exposure/constants.js` | drop setting, URL rule, delivery, read route, version | −22 |
| core | `src/exposure/probe.js` | doc only | 0 |
| core | `src/main/config.js`, `main/constants.js`, `main/index.js` | drop `exposure` schema, path, `exposedUrl`, `pageUrl` follow; Test reads the URL from the body | −18 |
| core | `src/targets/index.js`, `targets/constants.js`, `targets/offer.js`, `targets/runtime.js` | drop `pageUrl` offer and `parentPageUrl` | −16 |
| core | `contracts/constants.js`, `src/bridge/constants.js` | drop `setPageUrl` | −3 |
| core | `client.settings.js` | delete ExposureCard (+delivery); Test on the links card; restart check reads `quickAccessUrl` | −30 |
| core | `client.settings-kit.js` (+5 stamped copies by `scripts/client-stamps.mjs`) | copy + rule removal, new tips (incl. "may carry ?token=; sent to every connected DSH") | −10 (×6) |
| connector | `src/ui/quick-access.js` | one offer store; hosted reads it for `currentHosted` only | −22 |
| connector | `src/ui/constants.js` | drop `EXPOSED_URL`, `exposed` source | −16 |
| connector | `src/mcp/tools/handlers.js`, `tools/index.js`, `mcp-schema/{constants.js,index.d.ts,README.md}` + fishball `test-helpers/connector-contract/mcp-schema` mirror | drop `set_page_url` | −60 |
| connector | `src/wire/index.js`, `src/settings-page/constants.js`, `host-services/ui.d.ts`, `src/hosted/index.js` | drop `exposedUrl`; docs | −5 |
| connector | `client.js` (Sidebar AgentRow) | hosted shows `agentUrl` | −2 |
| connector-ui | `ui/src/client/client.shell.js` | `frameUrl` without the loopback test, `loopbackHostnames` gone (−3); Open in new window: `FrameChrome.openUrl`, button, `EMBED_UI.openWindow`, en/zh copy (+6) | +3 |
| instance | `src/native-runtime/constants.js`, `exposure.js`, `src/child/exposure-target.js` | `urlPath` → `['quickAccessUrl']`; simpler `validUrl` | −15 |
| docs | `dsh-fishball/DESIGN.md:628-630`, `docs/design/settings-redesign/IMPLEMENTATION.md`, connector + ui + instance READMEs | rewrite the Exposed URL rows | ≈ −20 |
| tests | core `tests/exposure/{delivery,rules}.mjs` (190) → ~50; connector `tests/sidebar/page-url-cases.mjs` (106) → ~70, `tests/contract/k1-mcp-schema/page-url-*` (78) → ~15; shell world cases for H1/Q7 +≈25; instance `tests/exposure/*` path edits | rewrite | ≈ −225 |

Source net ≈ **−288** lines (−338 with stamped kit copies); round 2 was −279/−329 (the ticket rebase, +6, is gone; the
Q7 button costs +6). Tests ≈ −225.

Edge (owner environment `.runtime/fb-token-only`, not repo code; ARCHITECTURE §4): follower ≈ +12 (cross-site iframe
navigation, token in a frame, `Location: /` for frames, partitioned cookie rewrite), its tests ≈ +40,
`fishball-vhost.conf` ≈ +6 (fetch-metadata map, CSP, token budget). Round 2 was +35/+70/+8.

## Failing-first tests (written by a separate subagent from this file alone)

Connector (`npm test -w dsh-agent-connector`):
- C1 current hosted entry + `set_access_url(u)` → `sidebar` `{url: u, source: 'agent'}`, snapshot `hosted.url = u`. (fails today: null/local)
- C2 hosted + no offer → `{url: null, source: 'local'}`; C3 Override wins over the offer (`source: 'override'`).
- C4 an older hosted entry (not `currentHosted`) offering a URL leaves the Fishball row's url null.
- C5 `tools/list` has no `set_page_url`; calling it → unknown-tool refusal. (fails today)
- C6 `effective(principal)` stays undefined for hosted; C7 revoke/disconnect withdraws the offer → `local`.
- C8 settings state entry has no `exposedUrl`; hosted `agentUrl` = offer; `quickAccessPublishedUrl` = `agentUrl`.
- C9 boundary: hosted offer `http://lan:8080/x?y` and `https://h/?token=abc` accepted unchanged (query kept), `user:pw@` refused, `null` withdraws.
Connector UI (shell world):
- U1 loopback page + `hosted.url = https://fb.example/?token=T` → iframe `src` = `https://fb.example/?token=T#view=chat&lang=<lang>`;
  the admit route is never requested. (fails today)
- U2 non-loopback page + the same URL → the same `src`; U3 loopback + null → admission at the loopback child (admit route
  asked once per open/Refresh/lang change); non-loopback + null → hostname-refused.
- U4 hosted iframe has no `sandbox` / `credentialless`, has `referrerpolicy=no-referrer`, `allow="clipboard-write *"`;
  U4b ready marker accepted only from the URL's origin.
- U5 quick access frame keeps `sandbox=allow-scripts` + `credentialless`; U6 child not ready → no frame;
  U7 url or language change → new frame keyed by generation + URL.
- U8 Open in new window: present on H1 and on A1 rows, absent on H3 (admission), H4, H6; click →
  `window.open(src or row url, <constant name>, 'noopener,noreferrer')` exactly once; label en/zh.
Core (`npm test -w fishball-core`):
- F1 parent link connected, `quickAccessUrl` set → `set_access_url` to the parent and remote targets, no `set_page_url` call ever. (fails today)
- F2 `GET api/fishball/exposure` → 404; `POST …/exposure/test` still answers the four results; with
  `https://h/p?token=T#x` the probe fetches `https://h/p` only (no query, no fragment).
- F3 hosted settings page: no Exposed URL card; Quick access row has Test; Restart bar when the Quick access URL's
  non-loopback host ≠ launch `trustedHost` (loopback / blank → null).
- F4 stored `exposure.url` only → nothing offered, no crash.
Instance (`npm test -w dsh-instance`):
- I1 child row reports core's `quickAccessUrl` (ignores `exposure.url`). (fails today)
- I2 `trustedAuthority`: `https://fb.areel.org/?token=a` → `fb.areel.org`; `http://h:8080/` → `h:8080`; loopback/blank/invalid → none.
- I3 restart carries the current Quick access URL, saved before the restart; next launch passes `--trusted-host`.
Edge (owner env, `cd edge && node --test …`):
- E1 `GET /?token=<right>` with `Sec-Fetch-Site: cross-site` (and `same-site`), `navigate`, `iframe` → 303 `Location: /`,
  one `Set-Cookie` with `SameSite=None`, `Secure`, `Partitioned`, the child's lifetime, no `Strict`, `referrer-policy: no-referrer`.
- E2 top-level (`none`, `document`) → 303 to the old landing, cookie partitioned too.
- E3 cross-site `fetch`/`POST`/WebSocket/`document` → 403; `?token=` with another parameter, on another path, on an upgrade → 403;
  wrong token in a frame → 401 and nothing reaches the parent or child; foreign `Origin` → 403.
- E4 nginx: the map passes only `cross-site:GET:navigate:iframe` and `…:document`; CSP header lists the two loopback sources;
  `burst=10 nodelay` lets 11 token requests through, the 12th → 429.

## Rollout inside the unified restart task t_fc8af593

0. Implement on `feat/single-sidebar-url`; per-package tests; independent review; lab check of H1, H3, H4, A1 and the
   button in the staging env (local-test-envs skill, browser-skill); commit; merge to `staging`. Spikes S1a–c before step 6.
1. **Backup first** (`~/.dsh/backups/single-sidebar-url-<UTC>/`, SHA256SUMS): main and child profile config
   (fishball-core row, connector token entries incl. `quickAccessOverride`), `<home>/fishball/runtime/exposure.json`,
   and the edge files of step 6 (`fishball-follower.mjs`, `fishball-vhost.conf`).
2. Note the current `exposure.url`, `quickAccessUrl` and the hosted entry's Override URL (it would win).
3. Install the new bundle (owner publishes / deploys as usual); the child copies its code from the host at launch.
4. Restart the **main DSH**, then **Fishball** (instance Restart).
5. Owner: Fishball → Settings → Connections → Quick access URL = `https://fb.areel.org/?token=<contents of the owner-token file>`
   (paste locally; never into chat) → Save → Test → Restart when the bar asks. Clear the connector Override URL unless intended.
6. Owner: install the edge change of ARCHITECTURE §4 (new follower + `fishball-vhost.conf`, `install-token-only.sh`
   pattern with backups; rollback script kept) and raise the Cloudflare `token=` rate rule to 30/min per IP.
7. Verify: the Fishball row signed in with no separate visit from a loopback main page and from `https://dsh.areel.org`;
   survives a frame reload and a language change; Safari → Open in new window signs in; chat + live updates; A1 rows
   unchanged but with the button; `tools/list` without `set_page_url`; logs clean (no token anywhere).
   Rollback = restore step-1 backups + previous bundle + restart.

## Spikes (lab dev-2; before rollout step 6)

All in lab slot **dev-2** (parent `http://127.0.0.1:46104`), per the local-test-envs skill; browser work with
browser-skill in the owner's Chrome (tabs we open only). Evidence: `/Volumes/SSD1/DSH-TestLab/evidence/dev-2/<UTC>-<sha>-cookie-jar/`.
A cross-site HTTPS name the browser trusts is needed: **owner one-time step** — Cloudflare tunnel ingress
`fb-lab.areel.org → http://127.0.0.1:13185` (a lab nginx copy of `fishball-vhost.conf`, `server_name fb-lab.areel.org`,
its own follower socket pointing at dev-2, its own lab token file). Never route it to the real Fishball. Remove it after the spikes.

- **S1a CHIPS in the owner's browser (stand-in, no Fishball).** Serve a stand-in (`.runtime/fb-token-only/lab-page` +
  two routes) behind `fb-lab.areel.org`: `GET /set` → `Set-Cookie: lab=1; Path=/; Secure; HttpOnly; SameSite=None; Partitioned; Max-Age=2592000`,
  `GET /` → shows whether `lab` arrived and posts `fishball:frame-ready`. Parent: `http://127.0.0.1:46199/` (a static page
  with `<iframe src="https://fb-lab.areel.org/set">`, then `/`). Record: (1) cookie present in the frame after reload;
  (2) after a full browser restart; (3) **absent** when the parent is `http://localhost:46199` and when `https://fb-lab.areel.org/`
  is opened top-level (separate partitions); (4) same with Chrome's "Block third-party cookies" on; (5) DevTools ▸
  Application ▸ Cookies shows the partition key `http://127.0.0.1`. Repeat 1–3 in Firefox ≥ 141 and Safari if the owner uses them
  (expected: Firefox works, Safari drops the cookie).
- **S1b In-frame token sign-in (dev-2 Fishball through the lab edge).** Lab follower + nginx with the §4 change. Before the
  repo code exists, the S1a parent page frames `https://fb-lab.areel.org/?token=<lab token>#view=chat&lang=zh`; with a branch
  build, dev-2's Quick access URL is that URL. Check: 303 `Location: /` with `SameSite=None; Secure; Partitioned`; the page
  opens in Chinese (fragment kept across the redirect); the frame posts `fishball:frame-ready`; chat sends and live updates
  (WebSocket) work; reloading the frame without the token stays signed in; parent `http://localhost:46199` → its own jar,
  signed in by its own load; ten opens within a minute stay under the new limits; Open in new window (Safari too) signs
  in top-level. Also capture every later `Set-Cookie` the child sends during a 10-minute session (a Strict refresh would
  need the same rewrite).
- **S1c Edge fences (node, like `edge/fishball-admission-smoke.mjs`, no browser).** Against the lab nginx+follower: the E1–E4
  cases above; follower and nginx logs contain no token. Run the edge suites:
  `cd edge && node --test fishball-follower.test.mjs fishball-admission.test.mjs fishball-wire.test.mjs`.
- **S1d Same-site parent (owner may skip; otherwise verified at rollout step 7).** A stand-in parent on another `areel.org`
  name frames the token URL: signed in (same-site navigation passes nginx today's way).
- **S3 External site (records the limit; no sign-in).** `curl -sI https://chatgpt.com/ | grep -i -E 'x-frame-options|content-security-policy'`
  into the evidence; in dev-2 set a connector Override URL `https://chatgpt.com/` on a lab agent, screenshot the refused
  quick access frame, then its Open in new window: a normal tab that keeps its own sign-in (first-party).
- **S4 DSH Desktop (only if the owner uses it; no lab slot).** Not run here. Known from DSH 0.2.2-rc.x: `dshDesktop.browser.acquire(<string>)`
  gives a named, in-memory partition; cookies are lost on restart.

## Open questions

Decided (owner, 2026-12-07, binding):
- **Q0 security — DECIDED: fixed token.** "登录用固定的 token，用户自己为自己的安全负责". The one-time public ticket is
  dropped entirely; the Quick access URL may carry `?token=<owner token>`, redeemed by the edge in the frame; the owner
  accepts that the value reaches every connected DSH (ARCHITECTURE §5).
- **Q7 Open in new window — DECIDED: yes**, on H1 and every A1 row (Safari and external sites). +6 lines, new copy.
- **Q8 main-DSH port — DECIDED: out of scope.** "这是我自己要做的设置，不是 fishball 要管的事，Fishball 只是个插件，不要管太多".
  No port, relay or main-DSH reachability topic in this plan; the edge's `frame-ancestors` names loopback hosts with `:*`.
- **Q9 auto sign-in on non-loopback pages — OBSOLETE**: the token URL signs in on every page name.

Still open (recommended answers; development can start with them):
- Q1 URL rule for the hosted frame: keep the one Quick access rule (any http(s), no credentials, query allowed). Recommended: yes.
- Q2 Test button: keep, on the Quick access row, every profile. Recommended: yes.
- Q3 New copy (en/zh) for the Quick access tip (mentions `?token=` and that every connected DSH receives the URL), the
  connector Override/Page URL tips and "Open in new window" / "在新窗口打开": owner approves wording at review.
- Q4 Source word for the hosted row: reuse "From agent"/"来自 agent" (no new copy). Recommended: yes.
- Q5 Was 1.2.0-alpha.1 (contains the Exposed URL) published? If yes, add the release note above.
- Q6 A URL without `?token=` in a frame with no cookie shows DSH's 401 page and, after 15 s, "Fishball didn't load".
  Recommended: accept (put the token in the URL, or use Open in new window).
