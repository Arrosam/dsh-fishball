# Single sidebar URL — plan

Branch `design/single-sidebar-url` from `staging` 44629d81. Design only: no code in this step.
Architecture and the edge requirements: [ARCHITECTURE.md](ARCHITECTURE.md).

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

## Behaviour matrix

"URL" = the connector's Override URL for that token entry ▸ else the agent's Quick access URL offer ▸ else none.
"Loopback page" = the main DSH page's own `location.hostname` is `127.0.0.1`, `localhost` or `[::1]`.

| # | Entry | URL | Main DSH page | Sidebar row | Frame | Change |
|---|---|---|---|---|---|---|
| H1 | hosted (current hosted entry) | set | loopback | the fixed **Fishball** row | **trusted frame** (no sandbox, not credentialless) of URL`#view=chat&lang=…`; the admit route is never called | **NEW** (was admission) |
| H2 | hosted | set | non-loopback | Fishball row | trusted frame of URL | source changes: Quick access URL instead of Exposed URL |
| H3 | hosted | none | loopback | Fishball row | one-time loopback admission | unchanged |
| H4 | hosted | none | non-loopback | Fishball row | "Open DSH at 127.0.0.1 to use Fishball" (hostname-refused), no frame | unchanged |
| H5 | hosted | any | any | hidden when the token entry has `sidebar: false` (Open Fishball still works) | as H1–H4 | unchanged |
| H6 | hosted | any | any | child not ready → state + Retry link, no frame | — | unchanged |
| A1 | added agent (not hosted) | set, agent connected | any | its own quick access row | sandboxed (`allow-scripts`) **credentialless** frame; message instead on browsers without credentialless | unchanged |
| A2 | added agent | none, or offline | any | no row | — | unchanged |
| A3 | hosted Fishball, seen by a **non-parent** DSH it connects to | set | any | that DSH shows it as an added agent (A1): sandboxed, cannot sign in | unchanged |
| O1 | older hosted entry (not `currentHosted`) | its own offer | any | its offer is ignored for the Fishball row | — | unchanged rule (now applied to the access offer) |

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
  (and `CHILD_UI.loopbackHostnames` if nothing else reads it).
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
| connector-ui | `ui/src/client/client.shell.js` | `remoteFrameUrl` without the loopback test; docs | −5 |
| instance | `src/native-runtime/constants.js`, `exposure.js`, `src/child/exposure-target.js` | `urlPath` → `['quickAccessUrl']`; simpler `validUrl` | −15 |
| docs | `dsh-fishball/DESIGN.md:628-630`, `docs/design/settings-redesign/IMPLEMENTATION.md`, connector + ui + instance READMEs | rewrite the Exposed URL rows | ≈ −20 |
| tests | core `tests/exposure/{delivery,rules}.mjs` (190) → ~45; connector `tests/sidebar/page-url-cases.mjs` (106) → ~70, `tests/contract/k1-mcp-schema/page-url-*` (78) → ~15; instance `tests/exposure/*` path edits | rewrite | ≈ −245 |

Source net ≈ −290 lines (−340 with stamped kit copies); tests ≈ −245.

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
- U1 loopback page + `hosted.url` → iframe `src = url#view=chat&lang=en`, admit route not requested. (fails today)
- U2 loopback + null → admission; U3 non-loopback + url → url; non-loopback + null → hostname-refused.
- U4 hosted iframe has no `sandbox` / `credentialless`, has `referrerpolicy=no-referrer`, `allow="clipboard-write *"`.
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
6. Owner, only for H1 (loopback main page): apply the edge changes in ARCHITECTURE.md §4b (nginx reload, follower untouched).
7. Owner: open `https://fb.areel.org/?token=<owner-token>` once, top-level, in each browser.
8. Verify: H1 at `http://127.0.0.1:<main>`, H2 at `https://dsh.areel.org`, chat + live updates, A1 rows unchanged,
   `tools/list` without `set_page_url`, logs clean. Rollback = restore step-1 backups + previous bundle + restart.

## Spikes and open questions (recommended answers)

- **S1 (blocks H1 on a real browser).** A loopback main page framing `https://fb.areel.org` is cross-site:
  today's edge refuses it (nginx `Sec-Fetch-Site: cross-site` → 403; CSP `frame-ancestors` lacks loopback;
  the child cookie is `SameSite=Strict`), and Safari/Firefox withhold or partition third-party cookies.
  Recommended: try ARCHITECTURE §4b in the owner's browser. If it fails there, open the main DSH as
  `https://dsh.areel.org` (same-site, works today) — no code fallback to admission (it would contradict the decision).
- Q1 URL rule for the hosted frame: keep the one Quick access rule (any http(s), no credentials). Recommended: yes.
- Q2 Test button: keep, on the Quick access row, every profile. Recommended: yes.
- Q3 New copy (en/zh) for the Quick access tip and the connector Override/Page URL tips: owner approves wording.
- Q4 Source word for the hosted row: reuse "From agent"/"来自 agent" (no new copy). Recommended: yes.
- Q5 Was 1.2.0-alpha.1 (contains the Exposed URL) published? If yes, add the release note above.
- Q6 An unsigned-in frame shows DSH's 401 page and, after 15 s, "Fishball didn't load". Recommended: accept; sign in top-level (step 7).
