# Single sidebar URL — plan

> **一句话说明（给 owner）**
> 1. 方案：侧边栏的 Fishball 只保留一个地址「Quick access URL」；只要填了公网地址，主 DSH 就一律打开公网地址。「Exposed URL」删掉。
> 2. 原因：今天主 DSH 偏偏忽略它自己托管的那个 Fishball 的地址；两个地址设置也让人分不清。
> 3. 登录：给内嵌的 Fishball 单独存一套 cookie（浏览器的「分区 cookie」，CHIPS）。它按你打开主 DSH 的地址分开保存，30 天有效，和你平时浏览器里的 cookie 互不干扰。
> 4. 从 127.0.0.1 打开主 DSH：主 DSH 每次用一次性票据替你在框里自动登录，不用输 token。从 https://dsh.areel.org 打开：和今天一样，在新标签页用 token 登录一次，管 30 天。
> 5. 你要做的：升级后把 Quick access URL 填成 https://fb.areel.org/；再换上 fb.areel.org 的新 nginx/follower 配置（文件和回滚脚本由我们准备）。Chrome、Edge、Firefox 可以；Safari 不支持分区 cookie，改用「在新窗口打开」。
> 6. 以后接 ChatGPT 这类外部网站：它们禁止被别的网页嵌入，网页版 DSH 嵌不进去，只能在独立窗口打开（登录由浏览器记住）。DSH 桌面版能内嵌并单独存 cookie，但要等 DSH 支持持久保存。

Branch `design/single-sidebar-url` from `staging` 44629d81. Design only: no code in this step.
Architecture, the edge requirements and the cookie-jar comparison: [ARCHITECTURE.md](ARCHITECTURE.md) (§7).

## Owner decision (binding, m07312)

> 主 DSH 对自己托管的这个 Fishball 会忽略它，这才是要解决的问题。这两个都是设置的侧边栏入口用的地址，所以应该直接暴露这个地址给主 DSH，即便是本地子实例，只要是设置了公网地址，也要走公网。

What that means here:

1. Fishball keeps **one** address setting: **Quick access URL** (`fishball-core` `quickAccessUrl`, sent with
   `set_access_url` to every connected DSH, the parent included — core already does this).
2. The main DSH **honours it** for the hosted Fishball's sidebar entry. Today the connector drops it
   (`quick-access.js:86` `agentUrl = !hosted && …`); that is the bug.
3. When a URL is set, the hosted entry opens it **even on a loopback main DSH page** (today a loopback
   page always uses the one-time admission: `client.shell.js:685`).
4. **Exposed URL** (`exposure.url`, `set_page_url`, its card, delivery state and route) goes away.

## Owner requirement on S1 (binding, 2026-12-07)

> 不能再存一套 cookie 用于打开 fishball 吗？还要考虑到如果以后接入 ChatGPT 等外部 AI 还需要打开其他公网网站。自然是能多保存一套 cookie 最好，体验最顺畅。

Decision (ARCHITECTURE §7 compares the five mechanisms):
- **Fishball now:** a separate, persistent cookie jar per main-DSH address = **CHIPS partitioned cookies**
  (`SameSite=None; Secure; Partitioned`, set by the fb.areel.org follower). On a loopback main page the main DSH
  signs the frame in **automatically** with its existing one-time admission ticket, sent to the public URL
  (H1). No token typing, no top-level visit needed for H1.
- **External sites later (ChatGPT etc.):** a browser page cannot frame them (they send `frame-ancestors` /
  `X-Frame-Options`) and nothing in a page can override that. Web DSH: open them in a named top-level window
  (the browser keeps their sign-in). DSH Desktop: Electron `<webview>` with its own partition; persistent only
  after an upstream DSH change. A DSH-side proxy for third-party sites is rejected (§7b).

## Behaviour matrix

"URL" = the connector's Override URL for that token entry ▸ else the agent's Quick access URL offer ▸ else none.
"Loopback page" = the main DSH page's own `location.hostname` is `127.0.0.1`, `localhost` or `[::1]`.

| # | Entry | URL | Main DSH page | Sidebar row | Frame | Change |
|---|---|---|---|---|---|---|
| H1 | hosted (current hosted entry) | set | loopback | the fixed **Fishball** row | **trusted frame** (no sandbox, not credentialless) of the **public admission**: the admit route's one-time path + query, rebased onto URL (`https://fb.areel.org/api/dsh-instance/admit?ticket=…`); the follower redeems it and sets the partitioned cookie | **NEW** (was loopback admission) |
| H2 | hosted | set | non-loopback | Fishball row | trusted frame of URL`#view=chat&lang=…`; signed in by the owner's top-level `?token=` visit (same partition `https://areel.org`) | source changes: Quick access URL instead of Exposed URL |
| H3 | hosted | none | loopback | Fishball row | one-time loopback admission | unchanged |
| H4 | hosted | none | non-loopback | Fishball row | "Open DSH at 127.0.0.1 to use Fishball" (hostname-refused), no frame | unchanged |
| H5 | hosted | any | any | hidden when the token entry has `sidebar: false` (Open Fishball still works) | as H1–H4 | unchanged |
| H6 | hosted | any | any | child not ready → state + Retry link, no frame | — | unchanged |
| A1 | added agent (not hosted) | set, agent connected | any | its own quick access row | sandboxed (`allow-scripts`) **credentialless** frame; message instead on browsers without credentialless | unchanged |
| A2 | added agent | none, or offline | any | no row | — | unchanged |
| A3 | hosted Fishball, seen by a **non-parent** DSH it connects to | set | any | that DSH shows it as an added agent (A1): sandboxed, cannot sign in | unchanged |
| O1 | older hosted entry (not `currentHosted`) | its own offer | any | its offer is ignored for the Fishball row | — | unchanged rule (now applied to the access offer) |

H1 on a browser without partitioned third-party cookies (Safari today): the frame shows the 15 s recovery;
Q7 adds an "Open in a new window" link there. A localhost/`[::1]` main page works too: the follower sends the
ticket's own loopback audience as `Host` (ARCHITECTURE §4b).

Only one sidebar row for the hosted agent (no second quick access row: `effective()` keeps excluding hosted).
A URL change applies live (snapshot → new frame), no restart of the main DSH. The `--trusted-host`
derived from it needs a **Fishball restart** (the existing "Restart needed" bar).

## Removed

- Core: setting `exposure.url`; `src/exposure/url.js`; route `GET api/fishball/exposure` and its delivery
  state; the `pageUrl` offer, `parentPageUrl()`, `MCP.tools.setPageUrl`; the Exposed URL card; kit rule
  `exposedUrl`; kit copy `fb.card.exposure`, `fb.exposedUrl`, `w.fromFishball`, `w.exposedFrom`, `w.sentTo` (if unused elsewhere).
- Connector: MCP tool `set_page_url` (K1 schema + the test-helpers mirror); `parseExposedUrl`,
  `EXPOSED_URL`, the `page` offer store, `setPageUrl`; `SIDEBAR_SOURCE.exposed` and its
  `QUICK_ACCESS_SOURCE` row; the settings-state field `exposedUrl`; the UI's loopback test in `remoteFrameUrl`
  (and `CHILD_UI.loopbackHostnames` if nothing else reads it). The loopback test now picks admission-rebased-onto-URL (H1)
  vs URL as is (H2) instead of admission vs URL.
- Instance: the Exposed URL rule restatement (`EXPOSURE.url`), replaced by "any http(s) URL without credentials".
- Kept on purpose: the Test button (moves onto the Quick access URL row), the `child-exposure` channel, its wire
  field `exposedUrl` and `exposure.json` (internal names; renaming would need a file migration), `childPort`.

## Migration (no compatibility layer)

- No alias, no automatic copy. Precedent: the owner's "destructive upgrade, no compatibility layer"
  (commit 31d648f3). A stored `exposure.url` is inert: DSH 0.2.2-rc.3 schemastery keeps unknown keys
  (checked: `Schema.object({quickAccessUrl})({…, exposure:{url}})` passes `exposure` through), nothing reads it.
- `set_page_url`: a new connector no longer lists it; an old Fishball's offer is an optional capability
  (`offer.js:28`) and is never called. A new Fishball with an old connector: the hosted row stays on
  admission (no worse than today). The bundle ships both sides together.
- `exposure.json` from an older run: read as before; the child re-reports at every attach, now from `quickAccessUrl`.
- The owner copies the value once during rollout (step 5 below). Release note: "Exposed URL is merged into
  Quick access URL; re-enter it there."

## Files and line estimates (net code shrinks)

| Package | File | Change | Δ lines |
|---|---|---|---|
| core | `src/exposure/url.js` | delete | −33 |
| core | `src/exposure/routes.js` | keep only the Test route; inline http(s) check | −20 |
| core | `src/exposure/constants.js` | drop setting, URL rule, delivery, read route, version | −22 |
| core | `src/exposure/probe.js` | doc only | 0 |
| core | `src/main/config.js`, `main/constants.js`, `main/index.js` | drop `exposure` schema, path, `exposedUrl`, `pageUrl` follow; Test reads the URL from the body | −18 |
| core | `src/targets/index.js`, `targets/constants.js`, `targets/offer.js`, `targets/runtime.js` | drop `pageUrl` offer and `parentPageUrl` | −16 |
| core | `contracts/constants.js`, `src/bridge/constants.js` | drop `setPageUrl` | −3 |
| core | `client.settings.js` | delete ExposureCard (+delivery); Test on the links card; restart check reads `quickAccessUrl` | −30 |
| core | `client.settings-kit.js` (+5 stamped copies by `scripts/client-stamps.mjs`) | copy + rule removal, new tips | −10 (×6) |
| connector | `src/ui/quick-access.js` | one offer store; hosted reads it for `currentHosted` only | −22 |
| connector | `src/ui/constants.js` | drop `EXPOSED_URL`, `exposed` source | −16 |
| connector | `src/mcp/tools/handlers.js`, `tools/index.js`, `mcp-schema/{constants.js,index.d.ts,README.md}` + fishball `test-helpers/connector-contract/mcp-schema` mirror | drop `set_page_url` | −60 |
| connector | `src/wire/index.js`, `src/settings-page/constants.js`, `host-services/ui.d.ts`, `src/hosted/index.js` | drop `exposedUrl`; docs | −5 |
| connector | `client.js` (Sidebar AgentRow) | hosted shows `agentUrl` | −2 |
| connector-ui | `ui/src/client/client.shell.js` | `frameUrl(pageUrl, admission, view, lang)`: loopback → admission path+query rebased onto the URL (keeps its base path), else URL + fragment; admission requested for loopback pages with or without URL | +6 |
| instance | `src/native-runtime/constants.js`, `exposure.js`, `src/child/exposure-target.js` | `urlPath` → `['quickAccessUrl']`; simpler `validUrl` | −15 |
| docs | `dsh-fishball/DESIGN.md:628-630`, `docs/design/settings-redesign/IMPLEMENTATION.md`, connector + ui + instance READMEs | rewrite the Exposed URL rows | ≈ −20 |
| tests | core `tests/exposure/{delivery,rules}.mjs` (190) → ~45; connector `tests/sidebar/page-url-cases.mjs` (106) → ~70, `tests/contract/k1-mcp-schema/page-url-*` (78) → ~15; instance `tests/exposure/*` path edits | rewrite | ≈ −245 |

Source net ≈ −279 lines (−329 with stamped kit copies); tests ≈ −235. The +11 against the first estimate is
the H1 auto sign-in; it replaces the owner's per-browser token visit for loopback pages.

Edge (owner environment `.runtime/fb-token-only`, not repo code; ARCHITECTURE §4b): follower +≈35 (public
ticket admission reusing `admit()`/`loginCookie()`, cookie attribute rewrite, Host from the ticket's audience,
cross-site navigation allowed), its tests +≈70, `fishball-vhost.conf` +≈8 (fetch-metadata map, CSP).

## Failing-first tests (written by a separate subagent from this file alone)

Connector (`npm test -w dsh-agent-connector`):
- C1 current hosted entry + `set_access_url(u)` → `sidebar` `{url: u, source: 'agent'}`, snapshot `hosted.url = u`. (fails today: null/local)
- C2 hosted + no offer → `{url: null, source: 'local'}`; C3 Override wins over the offer (`source: 'override'`).
- C4 an older hosted entry (not `currentHosted`) offering a URL leaves the Fishball row's url null.
- C5 `tools/list` has no `set_page_url`; calling it → unknown-tool refusal. (fails today)
- C6 `effective(principal)` stays undefined for hosted; C7 revoke/disconnect withdraws the offer → `local`.
- C8 settings state entry has no `exposedUrl`; hosted `agentUrl` = offer; `quickAccessPublishedUrl` = `agentUrl`.
- C9 boundary: hosted offer `http://lan:8080/x?y` accepted (Quick access rule), `user:pw@` refused, `null` withdraws.
Connector UI (shell world):
- U1 loopback page + `hosted.url = https://fb.example/` → admit route requested once; iframe `src` = `https://fb.example` + the
  admission's path and query (+ its fragment); never the loopback child origin. (fails today)
- U1b `hosted.url = https://h/base/` → `src` keeps `/base/` before the admission path; a new ticket per open/Refresh/lang change.
- U2 loopback + null → admission at the loopback child; U3 non-loopback + url → `url#view…`, admit route not requested; non-loopback + null → hostname-refused.
- U4 hosted iframe has no `sandbox` / `credentialless`, has `referrerpolicy=no-referrer`, `allow="clipboard-write *"`.
- U4b H1 ready marker accepted only from the URL's origin (not from the loopback child origin).
- U5 quick access frame keeps `sandbox=allow-scripts` + `credentialless`; U6 child not ready → no frame;
  U7 url change → new frame keyed by url; ready marker only from `new URL(src).origin`.
Core (`npm test -w fishball-core`):
- F1 parent link connected, `quickAccessUrl` set → `set_access_url` to the parent and remote targets, no `set_page_url` call ever. (fails today)
- F2 `GET api/fishball/exposure` → 404; `POST …/exposure/test` still answers the four results.
- F3 hosted settings page: no Exposed URL card; Quick access row has Test; Restart bar when the Quick access URL's
  non-loopback host ≠ launch `trustedHost` (loopback / blank → null).
- F4 stored `exposure.url` only → nothing offered, no crash.
Instance (`npm test -w dsh-instance`):
- I1 child row reports core's `quickAccessUrl` (ignores `exposure.url`). (fails today)
- I2 `trustedAuthority`: `https://fb.areel.org/?a=b` → `fb.areel.org`; `http://h:8080/` → `h:8080`; loopback/blank/invalid → none.
- I3 restart carries the current Quick access URL, saved before the restart; next launch passes `--trusted-host`.

## Rollout inside the unified restart task t_fc8af593

0. Implement on `feat/single-sidebar-url`; per-package tests; independent review; lab check of H1–H4, A1 in the
   staging env (local-test-envs skill, browser-skill); commit; merge to `staging`. Spike S1 done before step 6.
1. **Backup first** (`~/.dsh/backups/single-sidebar-url-<UTC>/`, SHA256SUMS): main and child profile config
   (fishball-core row, connector token entries incl. `quickAccessOverride`), `<home>/fishball/runtime/exposure.json`,
   and, if step 6 runs, `fishball-vhost.conf` (fb-token-only install pattern).
2. Note the current `exposure.url`, `quickAccessUrl` and the hosted entry's Override URL (it would win).
3. Install the new bundle (owner publishes / deploys as usual); the child copies its code from the host at launch.
4. Restart the **main DSH**, then **Fishball** (instance Restart).
5. Owner: Fishball → Settings → Connections → Quick access URL = `https://fb.areel.org/` → Save → Test →
   Restart when the bar asks. Clear the connector Override URL unless intended.
6. Owner, for H1 (loopback main page): install the edge change of ARCHITECTURE §4b (new follower + `fishball-vhost.conf`,
   `install-token-only.sh` pattern with backups; rollback script kept). Existing Strict cookies keep working top-level.
7. Owner, for H2 only: open `https://fb.areel.org/?token=<owner-token>` once, top-level, per browser (now a partitioned cookie).
8. Verify: H1 at `http://127.0.0.1:<main>` (signed in with no token visit; survives a frame reload), H2 at `https://dsh.areel.org`, chat + live updates, A1 rows unchanged,
   `tools/list` without `set_page_url`, logs clean. Rollback = restore step-1 backups + previous bundle + restart.

## Spikes (lab dev-2; before rollout step 6)

All in lab slot **dev-2** (parent `http://127.0.0.1:46104`), per the local-test-envs skill; browser work with
browser-skill in the owner's Chrome (tabs we open only). Evidence: `/Volumes/SSD1/DSH-TestLab/evidence/dev-2/<UTC>-<sha>-cookie-jar/`.
A cross-site HTTPS name the browser trusts is needed: **owner one-time step** — Cloudflare tunnel ingress
`fb-lab.areel.org → http://127.0.0.1:13185` (a lab nginx copy of `fishball-vhost.conf`, `server_name fb-lab.areel.org`,
its own follower socket pointing at dev-2). Never route it to the real Fishball. Remove it after the spikes.

- **S1a CHIPS in the owner's browser (stand-in, no Fishball).** Serve a stand-in (`.runtime/fb-token-only/lab-page` +
  two routes) behind `fb-lab.areel.org`: `GET /set` → `Set-Cookie: lab=1; Path=/; Secure; HttpOnly; SameSite=None; Partitioned; Max-Age=2592000`,
  `GET /` → shows whether `lab` arrived and posts `fishball:frame-ready`. Parent: `http://127.0.0.1:46199/` (a static page
  with `<iframe src="https://fb-lab.areel.org/set">`, then `/`). Record: (1) cookie present in the frame after reload;
  (2) after a full browser restart; (3) **absent** when the parent is `http://localhost:46199` and when `https://fb-lab.areel.org/`
  is opened top-level (separate partitions); (4) same with Chrome's "Block third-party cookies" on; (5) DevTools ▸
  Application ▸ Cookies shows the partition key `http://127.0.0.1`. Repeat 1–3 in Firefox ≥ 141 and Safari if the owner uses them
  (expected: Firefox works, Safari drops the cookie).
- **S1b Public ticket admission (dev-2 Fishball through the lab edge).** Lab follower with the §4b change. In dev-2, Quick access
  URL = `https://fb-lab.areel.org/` on a branch build (or, before the code exists, take the admit answer from DevTools and
  rebase it by hand within 30 s). Check: 303 with `SameSite=None; Secure; Partitioned`; the frame posts `fishball:frame-ready`;
  chat sends and live updates (WebSocket) work in the frame; reloading the frame needs no new ticket; the same ticket a
  second time → refused; a ticket older than 30 s → refused; parent opened as `http://localhost:46104` → admitted (Host taken
  from the audience). Also capture every later `Set-Cookie` the child sends during a 10-minute session (a Strict refresh
  would need the same rewrite).
- **S1c Edge fences (node, like `edge/fishball-admission-smoke.mjs`, no browser).** Against the lab nginx+follower:
  cross-site `GET navigate iframe` → passes; cross-site `fetch`/`POST`/WebSocket/`navigate document` → 403; `?ticket=` with
  another parameter, on another path, on a non-navigation or a WebSocket → 403; foreign `Origin` → 403; follower and nginx
  logs contain no ticket. Run the edge suites: `cd edge && node --test fishball-follower.test.mjs fishball-admission.test.mjs fishball-wire.test.mjs`.
- **S1d H2 regression.** Top-level `https://fb-lab.areel.org/?token=<lab token>` sign-in, then a stand-in parent on another
  `areel.org` name (owner may skip; otherwise verified at rollout step 8): the frame is signed in (same partition).
- **S3 External site (records the limit; no sign-in).** `curl -sI https://chatgpt.com/ | grep -i -E 'x-frame-options|content-security-policy'`
  into the evidence; in dev-2 set a connector Override URL `https://chatgpt.com/` on a lab agent and screenshot the refused
  quick access frame; `window.open('https://chatgpt.com/', 'dsh-agent-lab')` from the dev-2 page opens a normal tab that keeps
  its own sign-in (first-party).
- **S4 DSH Desktop (only if the owner uses it; no lab slot).** Not run here. Known from DSH 0.2.2-rc.x: `dshDesktop.browser.acquire(<string>)`
  gives a named, in-memory partition; cookies are lost on restart.

## Open questions (recommended answers)

- **Q0 (new, security).** Allow the one-time ticket on the public path (30 s, single-use, generation + audience bound, HTTPS;
  Cloudflare already sees the session cookies) and change the child cookie to `SameSite=None; Partitioned` with the CSRF fence
  moved to Fetch Metadata + Origin + `frame-ancestors`. Recommended: yes (ARCHITECTURE §5).
- Q1 URL rule for the hosted frame: keep the one Quick access rule (any http(s), no credentials). Recommended: yes.
- Q2 Test button: keep, on the Quick access row, every profile. Recommended: yes.
- Q3 New copy (en/zh) for the Quick access tip and the connector Override/Page URL tips: owner approves wording.
- Q4 Source word for the hosted row: reuse "From agent"/"来自 agent" (no new copy). Recommended: yes.
- Q5 Was 1.2.0-alpha.1 (contains the Exposed URL) published? If yes, add the release note above.
- Q6 H2 unsigned-in frame shows DSH's 401 page and, after 15 s, "Fishball didn't load". Recommended: accept; sign in top-level (step 7).
- Q7 "Open in a new window" link (top-level `window.open(url, name)`) in the hosted recovery state when a URL is set: the
  Safari path and the seed of the external-site path. +8 lines, new copy. Recommended: yes.
- Q8 `frame-ancestors` for loopback: exact main port if it is fixed; `http://127.0.0.1:*` (and localhost) only if the main DSH
  port changes per launch. Owner tells which.
- Q9 Auto sign-in for H2 too (admit route on non-loopback pages): not recommended now; it widens the admit route.
