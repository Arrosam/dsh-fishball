# F-WIRE core acceptance

Authority: fixed F-WIRE interface (2026-11-16), R-FB-01–14, R-REM-05, R-OA-14, Q-A3=B; frozen K3/K3a. Product source is opaque: bundles are installed, never imported for unit-level internal inspection. The architecture scan returns forbidden import specifiers only. Static patch checks use the SDK's public patch loader.

| Row | Technique | Observable oracle |
| --- | --- | --- |
| WIRE-EP-01..03 | EP | Public exports, forbidden dependency/import partitions, model seam, scoped tool tables |
| WIRE-DT-01 | DT | New main/preserved rows inserted once; all four retired rows absent |
| WIRE-SYS compositions | Integration/system, EP | Real standalone DSH: core; UI+core; board+UI+core, on both SDKs. Since SHELVE-BOARD "board" was a stand-in bundle (one trivial row); fishball-board was deleted from the repository (the user, 2026-11-30), so the board compositions are gone and only core and UI+core remain (UI+core is an integration row) |
| WIRE-SYS SHELVE | EP (board absent; the present and broken compositions were dropped with the board, 2026-11-30) | SHELVE-BOARD (the user, 2026-11-18: "fishball-board先从这次release中移除，我要改的地方太多了。先封存，留到下一批再说。所以不要预留在子实例的Fishball内。"): core's `set` is `{status: ok, missing: []}` in every composition, and with a copy of the stand-in DSH skips as incompatible; without the board the manager's prompt and tools never mention it |
| Service/manager | BVA/ST | Two ensure calls have one manager; the generated identity.id is never in the user's settings layer (DESIGN §20); restart keeps the manager id and the user layer. Generated id value/persistence: fishball-core/manager MGR-ID rows |
| Tools/persona | EP | Tools of the manager's own model request: ask/reminder/private-skill tools, read-only base set; none in DSH's global `tools.schemas()`; V3 persona names, retired names absent |
| Connect | DT | Loopback Host 127.0.0.1/localhost/[::1] on the listener's port × Origin http / https / absent → configuration refusal, never `web-callback-insecure`; GET/cancel shapes and no-store; callback no cookie returns 404 without pending attempt. Insecure partitions: todo E2E-CORE (DSH's fence refuses them with default trustedHosts) |
| Model | ST | Model of the manager's next request: unset → host default; routable → it, live; unroutable → default |
| Target | ST | line.kind target-unset → another kind after settings.mutate |
| BRAND-CONFIG-DT-01 | EP/DT, both SDKs | Every partition through core's main-row Config and status (unit), one malformed cold start (object) from an on-disk core row, and the deepseek cold start in ST-01: exact `fishball` / `deepseek` survive; absent, null, empty, unknown, wrong case, number, array (even `["deepseek"]`), and object give `fishball` in the public status snapshot. |
| BRAND-CONFIG-ST-01 | ST | From `deepseek`, reconcile each malformed value from disk in the same host: status stays available with `deepseek` or `fishball`. Valid edits through the same path must then select `fishball` and `deepseek`. |
| APPEARANCE-SAVE-ST-01 | ST | The ops the settings card sends (taken from the card in the scripted page) for a preset, then a Custom colour: accepted by DSH's settings service, read back, and read back after a restart of the same home. |
| APPEARANCE-SAVE-DT-01 | EP/ST | Hand-written appearance: text, number, null, list, object with bad members. Core starts; `identity.name` saves, reads back and survives the restart; one appearance save then stores an ordinary object that survives the next restart. DSH itself stores a list as `{}` once another setting is saved. |

## Deferred
- E2E-CORE: cross-machine HTTPS callback completion and actual approval browser redirect. Includes matching Host web redirect_uri, callback state/issuer/PKCE success/error/replay and browser-cookie independence during an active attempt. No hosted child is launched.

## Harness boundaries / ambiguities
- The live selection is read as the model of the manager's next request (scripted model digest); Agent.options holds the create-time options only.
- Every Connect POST must pass DSH's own fence first (dsh-client-connection isTrustedApiRequest): Host loopback, bind address or trustedHosts, and Origin of the same authority. A foreign Origin (e.g. `http://127.0.0.1` without the port) is 403 before core.
- Connect configuration validation precedence among no target and no metadata is unspecified: loopback rows accept any declared configuration refusal, not an invented precedence.
- Core tool table representation is not frozen in prose, so the static row checks its serialized data for the required names. Runtime scope is checked separately.
- Fake connector is optional; no real connector is installed. Full OAuth round-trip belongs to existing link-save coverage and E2E-CORE.
- All test homes are under the repo's TEST_HOMES (os.tmpdir(); FBTEST_TEST_HOMES moves it), standalone profiles only. Both SDKs use the existing scripted host LLM. Browser binary points to a missing executable.

## MULTI-1: multiple DSH targets (system rows, multi.mjs)

Authority: PLAN-MULTI §3–§7, D01–D11, Q01–Q12; core contracts README "MULTI-0 amendment" (and its
security amendment), targets.d.ts, ui.d.ts, ask-card.d.ts, events.d.ts, link.d.ts; SEAM_TARGETS;
K1 MULTI-0 identity resource and push. Product code is opaque: core runs as an installed bundle in a
real standalone DSH (world.mjs), or a hosted child stand-in (fixtures/child-row: a row with the
published id `dsh-instance-child` and a volatile `targetUrl`, as the instance's own row). Targets are
fake DSH MCP servers (fake-dsh.mjs). Expected values: targets-oracle.mjs (the freeze, restated).

| Row | Technique | Oracle |
| --- | --- | --- |
| MULTI-TGT-EP-01 | EP (standalone first run) | `{version: 1, targets: []}`; GET `/api/fishball/targets` same; apiVersion 2; `ui.targets` members; scalar ui.link/connect/pairing and `/api/fishball/connect{,/cancel}` gone |
| MULTI-TGT-EP-02 | EP (URL classes) | insecure → `target-insecure`; malformed / blank → `target-invalid`; https → `t-`+16 id, `e-`+16 epoch, canonical URL; equal canonical URL (variant too) → `target-duplicate` |
| MULTI-TGT-DT-01 | DT (confirmed × known × endpoint change) | unconfirmed → `confirmation-required`, nothing changes; unknown id → `unknown-target`; same-endpoint edit keeps epoch, new endpoint replaces it; confirmed remove |
| MULTI-TGT-BVA-01 | BVA (12 targets, Q12 no cap) + ST (restart) | all accepted, ascending order; graceful restart keeps id/url/epoch/order |
| MULTI-TGT-EP-03 | EP (never discovered) | every TargetView field; name/serverName null; not-set; identity pending; removable/urlEditable true |
| MULTI-HOST-EP-01 set / blank | EP (hosted URL set / blank) | first target `parent`/`parent`, URL from the setting or not-set; not removable / editable (`target-reserved`); parent URL duplicate; an added target never configures DSH_AGENT_TOKEN, hosted-agent, pending-token-origin |
| MULTI-CRED-EP-01 | EP (same origin, two endpoints) | A's token saved only as `fishball-core/token-<id>-<epoch>`; refs differ; parent names untouched; no token in the snapshot |
| MULTI-CRED-ST-01 | ST (connected → URL edit → removed) | retired epoch's token record and reference gone; removal deletes the rest; no remote call |
| MULTI-CRED-EP-02 | EP (one CIMD) | one `connect.clientMetadataUrl` serves every target |
| MULTI-NAME-EP-01 | EP (discovery field) | name = `_meta[serverInfo].name` (title and top-level serverInfo are decoys); identity live; listen subscribes to both URIs |
| MULTI-NAME-EP-02 | EP (no identity resource) | identity unsupported; name still read |
| MULTI-NAME-DT-01 | DT (D07/Q03 examples) | A null, B (2); A renames → B stays; C lowest free; literal `Office-DSH (2)` counts; restart keeps allocations |
| MULTI-NAME-ST-01 | ST (rename into held name) | renamer gets (2); holder keeps its name |
| MULTI-NAME-ST-02 | ST (burst of 5 pushes; quiet window) | rediscovery follows the push; ≤ 2 discoveries for the burst; no discovery without push (no polling) |
| MULTI-NAME-ST-03 | ST (stream drop → reopen) | rediscovers after the new acknowledgement; picks up the changed name |
| MULTI-NAME-ST-04 | ST (transient discover failure → push) | name kept, identity stale; recovers live |
| MULTI-NAME-ST-05 | ST (auth refusal) | state failed; namespaced tools withdrawn |
| MULTI-TOOL-EP-01 | EP (exposed / withheld / local) | per target exactly the frozen names for model-visible K1 tools; no link-owned tool, per-target ask_user, or bare remote name; reminders once; ≤ 64 `[A-Za-z0-9_-]`; description = random-marker untrusted block with `toolSource(JSON name)`, then the trusted text |
| MULTI-TOOL-BVA-01 | BVA (README examples) | `办公室-DSH` → `dsh`; `<b>x</b>` → `b-x-b`; 200 chars → readable 16; raw name kept as display |
| MULTI-TOOL-ST-01 | ST (rename) | old names withdrawn, new offered; a call reaches only its own target; a withdrawn name never reaches another target |
| MULTI-TOOL-ST-02 | ST (URL edit during an in-flight call) | the call completes on the original endpoint only |
| MULTI-EVT-SYS-01 | EP (same eventId on A and B) | two manager messages `fbe_<handle>`; acks per target |
| MULTI-ASK-SYS-01 | EP (routes × unknown ids) | (re-baselined, NO-DIRECT-TO-USER part 2, 2026-11-30) the removed `{handle, choice}` answer body → 400 `invalid-arguments`, nothing sent; every target POST route with an unknown id 404 `unknown-target`; missing id 400/404; duplicate add 409; insecure add 400; unconfirmed remove 409 |
| MULTI-SVC-DT-01 | DT (bridge/attention × live / epoch mismatch / removed) | only the named target; mismatch and removed fail closed with `unknown-target`, nothing sent |
| MULTI-SVC-EP-01 | EP (status shape) | `{fishball, guards, set, targets, brand: {style}}`; no scalar members; targets = list(); contributedTools 0 counted; absent stored logo theme → fishball |
| MULTI-SVC-ST-01 | ST (two targets) | one manager session; reminder tools once |

Re-baselined WIRE-SYS rows (withdrawn oracles replaced): apiVersion 2 and `ui.targets` shape; the
no-target status is an empty target list (no scalar `line`); Connect runs on the per-target route with
an added target (the K3a routes answer non-200); "target settings" became "an added target appears in
the status snapshot" (the `target.url` setting is withdrawn).

### Ambiguities (not invented)
- Same origin, two endpoints: K3a's connector check pins the protected resource to `/api/agent/mcp`,
  so a second endpoint path on one origin cannot pass it; MULTI-CRED-EP-01 proves isolation with one
  connected and one unconnected target instead.
- The withdrawn K3a routes: "withdrawn" is checked as "not 200" (404 / 405 / 503 are all accepted).
- A target POST route body without `targetId`: 400 (malformed) or 404 (missing id) are both read from SEAM_TARGETS.
| MULTI-TOOL-EP-02 | EP (adversarial server name) | the name stays inside the random-marker block of every description; the persona names the scheme `mcp__<dsh>__<tool>_<id>` and no server name |

- Not asserted (not in the freeze): the implementer's trusted `DSH target id <id>.` line and the
  before-discovery wording of descriptions; only the frozen framing (`TARGETS.text.toolSource` inside
  the `TEXT.untrustedOpen/Close` block, then the trusted description) is checked.
| MULTI-TGT-EP-04 | EP (loopback alias) | `127.0.0.1:P` → `localhost:P` is another origin: a new epoch |
| MULTI-CONN-ST-01 | ST (two attempts → B completes → A completes) | distinct `state`; a second begin answers the same URL; each authorized with its own `connect-<id>-<epoch>` grant; no overwrite |
| MULTI-CONN-DT-01 cancel / remove / url edit / url edit to another origin | DT (what ends A's attempt) | the late completion saves no grant for A and does not authorize it; B's attempt completes |
| MULTI-CONN-ST-02 web callback | todo E2E-CORE | the web callback needs an https Origin a default standalone DSH refuses; state routing is checked through the loopback callbacks |

- Not black-box testable: "a name bound to another tuple (including a retired one) is never
  registered" needs a 12-hex digest collision between two tuples; no fixture can construct one.
| MULTI-ASK-SYS-02 | EP (equal approvalId on A and B) | (re-baselined, R2 2026-11-30) no card in the asks frame, no target ask_user offered, no approval_answer and no notice on either target; the offer reaches Fishball from both targets |
| PERMISSION-NODIRECT-EP-01 ×3 | EP (removed flag true / false / absent) | a polled permission and two manager turn ends → no card, no notice, no approval_answer at all (no escalate); the offer reaches the manager turn; no target ask_user |
| PERMISSION-NODIRECT-EP-02 | EP (removed notice code) | a `permission-escalated` notice for a live permission → no card, no notice on either target; Fishball's own approval_answer reaches its target unchanged |
| PERMISSION-NODIRECT-DT-01 | DT (every kind × turn end) | permissions (flag true / false / absent), a question and a plan review, two turn ends → nothing sent to the target, no card |

## MULTI-1 lifecycle regressions (lifecycle.mjs; the lead's four requirements, 2026-11-18)
Harness additions: the hosted stand-in row may live in the profile's own patch (`liveChild`),
rewritten at every start as the instance's overlay is, and changed live (`setChildUrl`: the patch
rewritten, then dsh-app-boot's public `reconcileProfilePatches`); a handoff token the stand-in
writes to `DSH_AGENT_TOKEN` at its start (`handoff`); core off/on (`disableCoreAt`, `enableCore`),
DSH shutdown (`shutdownAt`) and an add racing core's close (`addThenDisable`). The fake records
when its listen streams close and the time of each request.

| Row | Technique | Oracle |
| --- | --- | --- |
| MULTI-LIFE-CRED-DT-01 1 same URL | DT (URL same × saved copy) | epoch kept; hosted copy kept, bound to it, used |
| … 2 changed URL, saved copy | DT (URL changed × saved copy) | new epoch; E1 copy deleted or rebound, never presented to the new endpoint; not connected on it |
| … 3 changed URL, pending reference bound to E1 | DT (URL changed × pending bound to E1) | DSH_AGENT_TOKEN unset; E1 pending binding gone; value never presented |
| … 4 changed URL, fresh unbound handoff | DT (URL changed × new unbound value) | stale copy never presented; new value used, saved bound to the new epoch |
| … 5 unbound handoff before any connection | EP (first start) | the handoff is kept and used |
| MULTI-LIFE-SAVE-ST-01 | ST (E1 → change with failing store → writable → change) | still listed on E1 with its URL, connected, answering calls; a later change gets a new epoch |
| MULTI-LIFE-DRAIN-ST-01 ×2 | ST (connected → core off / DSH shutdown) | after it resolves: no request to any target, no open listen stream |
| MULTI-LIFE-DRAIN-ST-02 | ST (add in flight → close) | no runtime for the added target after the close |
| MULTI-LIFE-DRAIN-ST-03 | ST (off → on) | exactly one listen stream per target again |

Fixture note: "saving the new epoch fails" is produced by making DSH's `storages` folder and files
read-only (chmod) during the change; the rows restore the modes in `finally`.
| MULTI-LIFE-CRED-ST-02 interrupted retirement | ST (E1 material persisted → durable parent already on current URL / E2 → restart, no URL change) | precondition read back: saved and pending parent records bound to E1; after the start: epoch still E2, neither record bound to E1, V1 never sent, the fresh mismatched V2 in DSH_AGENT_TOKEN not unset. Fixture: E1 records core wrote, re-written after a normal retirement through DSH's `modifyRecord` |

## Running managed sessions of a target (running-sessions.mjs, running-sessions-link.mjs)

Requirement: the lead's relay of the user's feature (2026-11-21): a target's view carries the
Fishball-managed sessions that are RUNNING (`TargetView.runningSessions`), read with `sessions_list`
on connect and after a polled session event, never on a timer. Level: unit on `targets/sessions.js`
over a scripted link, and `createTargets` with the scripted link swapped in by a resolve hook
(retirement.mjs's pattern); no network.

| Row | Technique | Expected |
| --- | --- | --- |
| SESSIONS ST connect | ST (unknown → connected) | `null` before; one `sessions_list` `{limit: 100}` on connect; `null` until it answers |
| SESSIONS EP page × trigger | EP (state, turn-finished, handover, takeback, retirement) | one more call each |
| SESSIONS EP other pages | EP (every other K1 type, contributed, no events, refused / malformed pages) | no call |
| SESSIONS EP not connected | EP | a trigger sends nothing |
| SESSIONS ST coalescing | ST (5 triggers in flight) | one call in flight, exactly one follow-up, its answer kept; a later trigger reads again |
| SESSIONS DT running × kept | DT | only `running: true` with a string id, as `{sessionId, title}`; a non-string title is `''`; markup kept verbatim |
| SESSIONS ST stop and no change | ST | a stopped session leaves; an equal answer fires no change |
| SESSIONS EP failure × kind | EP (refused, disconnected, thrown, no array, nothing) | last list kept; one warn; the code logged, never the error text |
| SESSIONS ST leave connected | ST (connected → unreachable → connected) | `null` at once; the old connection's late answer dropped; the reconnect reads |
| SESSIONS ST reconnect in flight | ST | the new connection is read again; its answer kept |
| SESSIONS ST dispose | ST | no listener; a late answer changes nothing; no call |
| SESSIONS ST TargetView | ST (integration) | `runningSessions` follows the read, emits a snapshot on a change and none on an equal answer, `null` after a drop |
| SESSIONS ST removed target | ST (integration) | a late answer after remove emits nothing |

## SESSIONS-SUBAGENTS: a session stays listed while a subagent runs ([running-sessions-subagents.mjs](running-sessions-subagents.mjs))

Requirement (relayed by the lead 2026-11-29): a session is listed iff `running === true` OR `runningSubagents` (the connector's count of running direct subagents) is an integer > 0; a malformed count (missing, negative, non-integer, string, NaN, boolean, null) is 0, so an older connector behaves as before. Each entry stays `{sessionId, title}`.

| Row | Technique | Expected |
| --- | --- | --- |
| DT running × runningSubagents | DT, BVA (-1 / 0 / 1 / 2, 0.5 / 1.5), EP (many, MAX_SAFE_INTEGER, malformed kinds) | running true: always listed; otherwise listed only for a positive integer count |
| DT shape / mixed / older connector | DT, EP | entries are exactly `{sessionId, title}`; the rule per session in answer order; no field anywhere = only running true |
| ST one session over reads | ST (unit) | running,0 → idle,1 → idle,many → running,many stay listed with no onChange; idle,0 leaves (onChange); equal empty answer no onChange; idle,1 returns; field gone leaves |
| ST TargetView | ST (integration) | `runningSessions` keeps the session while a subagent runs; snapshot re-emits on removal and return, never on an unchanged set |

## SESSIONS-WATCH: re-read while a Fishball page watches ([running-sessions-watch.mjs](running-sessions-watch.mjs))

Requirements S1–S8 (the image-loop branch, relayed by the lead 2026-11-22). Interval `TARGET_SESSIONS.watchIntervalMs` = 15000 ms.

| Row | Technique | Expected |
| --- | --- | --- |
| BVA interval | BVA | the constant is 15000; the armed interval uses it; createTargets with the mock clock: 14999 ms no read, 15000 ms one read per connected target |
| ST S1/S2 | ST | a session that starts / stops by itself enters / leaves the list after one interval, onChange each time; an unchanged answer fires none |
| ST S3 | ST | watching false → true reads at once; true → false → true reads again, one live interval; watching at creation reads only once connected |
| EP/ST S4 | EP (no watch / idle / watching), ST | no timer and no read without a page; the last page leaving clears the interval and reads stop |
| DT/ST S6 | DT (watching × connected) | never connected or dropped: no read, list `null`; reconnect reads once and the interval resumes |
| ST/EP S7 | ST, EP | ticks during a call in flight make exactly one more call; refreshOn pages and session calls still read; a failed interval read keeps the list, logs a code only |
| ST dispose | ST | the interval cleared, the watch listener removed, nothing reads |
| EP unref | EP | the default timer is unref'd (no active Timeout) |
| page stream as watch | ST, BVA (1 / 3 streams) | watching()/onWatch follow the first open and the last close (abort or cancel) only; dispose tells false once; S5 one interval and one read per interval however many streams; S8 still one GET route |
| SYS S1–S4 | system | real DSH (core + fishball-ui), fake target, page stream read from Node: no read without a stream; one at once on open; a self-started session in `ui.targets.list()` and the strip topic within one interval; gone within one interval; reads stop after the stream closes |
