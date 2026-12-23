# U-DRAW: use cases and derived tables

Written from the requirements alone (requirements 1.34, 1.38 Q-U1 / Q-U2, 1.41 Q-G3 / Q-G4 / Q-G5,
QD4, decided item #77; R-ARCH-04, R-UI-01/02/03/04/05/08/09/10/13, R-NAME-05/08, R-FN-01,
R-EXT-13, design §13.6), the observable contract the dev session relayed (2026-11-16), and its
correction of the same day (the V2 `dshConnector` fallback, `legacy`, stays until C-WIRE). Nothing
under `packages/dsh-connector-ui/src/**` or `packages/dsh-connector-ui/index.js` (now
`packages/dsh-connector/ui/src/**` and `packages/dsh-connector/ui/index.js`) was read.
`cases.mjs` registers one test per row below, named `<id> <row> [SDK …] <title> (<spec rows>)`.

**Seams.** Real: each SDK's Cordis and plugin loader; C-EXT `createContributions`; C-UI-BACKEND
`createUiBackend` (its routes, stream, latch and notice); embed-UI's host half loaded as a loader
row by file URL (so C-EXT traces the namespace to its package); embed-UI's browser chunks run in a
`node:vm` page, applied by the SDK's Cordis. Fake: K3 `dshConnectorHandover` (the C-UI-BACKEND
suite's `FakeHandover`), K3 `dshInstanceChild`, `appReady`, DSH's `connection.fetch` (an in-process
route table the page's `fetch` and `EventSource` are answered from), and the client services
`slots`, `locale`, `configForms`, `pluginNavigation`, `layout`. React is the hook shim of
dsh-connector-test-helpers/page/react-shim.mjs (no React is installed). No child DSH, no DSH home, no network.

**Actors.** The *owner* (the user at the main DSH page); an *agent* (any principal calling the
contributed tools through C-EXT); *embed-UI* (`dsh-connector-ui`, host half and browser half); the
*connector* (C-EXT and C-UI-BACKEND); the *instance* (`dshInstanceChild`).

## Use cases

### UDRAW-UC-01 Open the window onto the hosted child (R-UI-02, Q-G3, #77, R-UI-03 amended, §13.6; UIM-UC-01)
- Pre: C (UI backend + tools) + I (child ready) + U; the page is at a loopback host.
- Main: the sidebar has the `fishball` entry; mounting the `fishball` main view shows
  `section[data-fishball-embed]` with `[data-fishball-embed-state=ready]` and an iframe whose `src`
  is exactly the one-time `url` the admit route returned; mounting POSTs `opened` once.
- A1: the page host is not loopback → `[data-fishball-hostname-refused]` with "Open DSH at 127.0.0.1
  to use Fishball", no iframe.
- A2: the child is not ready → its state (and code) tag, a "Retry" link that calls
  `pluginNavigation.openBundle('dsh-instance')`; no iframe, no hint, no `[data-fishball-frame-retry]`.
- E1: no usable instance → the hint (UC-08).
- Post: no Retry route exists (`/api/dsh-connector-ui/child/retry` is not registered); the
  locator's `retry` is never called by embed-UI.

### UDRAW-UC-02 Hand over an unmanaged session (R-UI-10, R-UI-05, Q-G5, R-NAME-05/08; HAND-UC-01)
- Pre: C + U; one or more enabled, paired principals.
- Main (one target): the session header shows `[data-fishball-hand-over][data-fishball-target=<key>]`
  "Hand over to <name>" with a light; pressing it opens the note dialog; the owner types a note and
  confirms → POST `handOver {sessionId, principalKey, note}` → the hand-over service gets exactly
  those; the stream's next snapshot marks the session: the row shows "Managed by <name>", the header
  Take back.
- A1 (many targets): "Handover to…" opens a menu, one item per target (id = key); picking one opens
  the dialog; confirming hands over to that key.
- A2: the session row's "..." menu offers one item per target with the same label.
- E1: the backend refuses (`unknown-session`, `conflict`, `no-agent`, `operation-failed`) →
  `[role=alert][data-fishball-refusal=<code>]`; the session stays unmanaged.
- E2: no target → no Hand over control, in the header and in the row menu.
- UI-FIX-D (2026-11-18): "the session header" is DSH's two header seats. Hand over / Handover to… /
  Take back sit in the right-aligned `conversation.session.header.utilities` (to the left of DSH's
  own utilities); "Managed by <principal>" stays title-adjacent in `conversation.session.header.actions`.
  The rows mount both seats as one header; behaviour, hooks and routes are unchanged. Their real
  layout (no overlap with DSH's buttons at 320–1440 px) is packages/dsh-connector/ui/tests/layout.

### UDRAW-UC-03 Take back a managed session (R-UI-05, R-UI-10; HAND-UC-02)
- Main: a managed session shows `[data-fishball-managed-by]` with the principal label and
  `[data-fishball-take-back]` "Take back"; one click POSTs `takeBack {sessionId}`; the mark goes and
  the Hand over control comes back, live.
- A1: the row menu offers Take back for a managed session.
- E1: refusal (`unknown-session`, `not-managed`, `operation-failed`) → alert with that code.

### UDRAW-UC-04 An agent notifies the owner (R-FN-01)
- Main: an agent calls `<alias>.notify {message}` → the overlay shows `[data-fishball-notice]` with the
  message as plain text and `[data-fishball-notice-count]` = 1; the fish is lit.
- A1: important → `[data-fishball-notice-important=true]` and the fish's important flag.
- A2: a newer notice → the text is replaced; the count is 2.
- A3: clicking the bubble POSTs `dismiss` → the bubble goes.
- A4: opening the window → the bubble goes.

### UDRAW-UC-05 The attention light (§13.6, R-UI-04; EXT-UC-04)
- Main: `<alias>.attention.signal {important: false}` → `[data-fishball-fish-light=on]`;
  `{important: true}` → also `[data-fishball-fish-important=true]`; opening the window → off.

### UDRAW-UC-06 The contribution (R-EXT-13 amended, R-FN-01, §13.6; EXT-UC-04)
- Main: with `dshConnectorUi` and `dshConnectorTools`, `tools/list` holds `<alias>.notify`,
  `<alias>.attention.signal`, `<alias>.attention.state`, `<alias>` = K2's alias of `dsh-connector-ui`.
- A1: embed-UI disabled → the three leave `tools/list`; latch and notice reset; enabled → back.
- E1: no `dshConnectorTools`, or no `dshConnectorUi` → the tools are absent.

### UDRAW-UC-07 Embed-UI without a local connector (Q-U1, R-UI-09 amended, R-ARCH-04)
- Main: neither `dshConnectorUi` (apiVersion 1) nor the V2 `dshConnector` → once the app is ready
  one `logger.error` line containing `connector-missing` and no `instance-missing`; GET services
  answers `{ok: true, connector: false, ui: {}}`; every other route answers 503
  `{ok: false, code: 'connector-missing'}`; the browser half registers nothing.
- A1 (correction 2026-11-16): only the V2 `dshConnector` → `legacy: true`, no `connector-missing`,
  no tools.

### UDRAW-UC-08 Connector without an instance (R-UI-01, R-UI-08 amended, QD4, Q-G3)
- Main: one `logger.warn` line containing `instance-missing`; the fish, the marks, Hand over, the
  prompt and the main view with the hint "No Fishball child instance is running here. Open your
  Fishball instance's own page." (no iframe, no state tag); the tools are contributed.

## Equivalence partitions

| Id | Rows |
| --- | --- |
| UDRAW-EP-01 availability (host) | 1 ui+tools+child v1; 2 ui+tools, no child; 3 ui+tools, child apiVersion 2; 4 ui+tools, child row disabled; 5 nothing; 6 child only; 7 tools + child, no ui; 8 ui apiVersion 2 + tools + child; 9 ui + child, no tools; 10 V2 `dshConnector` + child (legacy). Each row: services `{connector, page, legacy}`, the error / warn lines, the tools |
| UDRAW-EP-02 availability (browser) | 1 full → fish, main, overlay, marks seats; 2 no instance → the same seats, the main view is the hint; 3 no connector → nothing registered; 4 child only → nothing; 5 services read fails → nothing; 6 legacy → no marks seats (tested as UDRAW-UC-07 A1) |
| UDRAW-EP-03 child not ready | stopped, failed + `NATIVE_CHILD_EXITED`, starting, waiting, stopping, disabled + `NATIVE_DISABLED` → state tag (+ code tag), Retry link, no iframe, no hint (run as UIPD-DRAW-NOTREADY) |
| UDRAW-EP-04 refusal codes | handOver: `unknown-session`, `conflict`, `no-agent`, `operation-failed`; takeBack: `unknown-session`, `not-managed`, `operation-failed` → alert with that code |
| UDRAW-EP-05 principal labels (HAND-EP-02 rows 2, 2a, 3, 3a, 6, 8, 9) | 1 named online → "Hand over to Navigator", green, "online"; 2 named offline → red, "offline"; 3 nameless → "Hand over to ID: agent-x", `ID:` in `<strong>`; 4 named "ID: agent-y" → plain, no `<strong>`; 5 markup name → literal text, no element; 6 no principal named Fishball → no "Hand over to Fishball"; 7 a principal named Fishball → "Hand over to Fishball"; marks: "Managed by <name>" / "Managed by ID: <id>" |
| UDRAW-EP-06 page host | 1 `localhost` → frame; 2 tunnel name → refused text, no admit url |
| UDRAW-EP-07 withdrawn surfaces | 1 no `client.records.js`; 2 no `tool.call.toolview` / `conversation.chat.node` registration; 3 no Retry route (tested as UDRAW-UC-01 post); 4 no `[data-fishball-frame-retry]` (run as UDRAW-UC-01 main); 5 locale namespace `fishball` in en and zh |

## Boundary values

| Id | Values |
| --- | --- |
| UDRAW-BVA-01 target count (HAND-EP-02 rows 1, 2, 4, 5) | 0 → no control; 1 → one button; 2 → dropdown of 2 in order; 3 → dropdown of 3 in `targets` order |
| UDRAW-BVA-02 notice count | 1 after the first notice; 2 after the second; none after the click; 1 again after the next |
| UDRAW-BVA-03 diagnostics | before `appReady` fires → 0 lines; after → exactly 1; without `appReady` → exactly 1 at once; a second activation of the row → at most one more |
| UDRAW-BVA-04 note | empty note → the service gets `''` or no note; a typed note → exactly that text |
| UDRAW-BVA-05 `opened` per mount | 1 after a mount; still 1 after re-renders; 2 after unmount + mount |

## Decision tables

**UDRAW-DT-01 the fish** (snapshot `light` → fish attributes)

| Rule | cause | light.on | light.important | `data-fishball-fish-light` | `data-fishball-fish-important` |
| --- | --- | --- | --- | --- | --- |
| 1 | nothing | false | false | off | absent |
| 2 | signal(false) | true | false | on | absent |
| 3 | signal(true) | true | true | on | true |
| 4 | notify | true | false | on | absent |
| 5 | notify(important) | true | true | on | true |

**UDRAW-DT-02 the main view** (page, child, page host → drawn). Covered in UIPD-DRAW-HINT, UIPD-DRAW-NOTREADY, and UDRAW-UC-01 main / A1, respectively.

| Rule | page | child | host | drawn |
| --- | --- | --- | --- | --- |
| 1 | false | – | loopback | hint, no iframe, no state tag |
| 2 | true | not ready | loopback | state tag, Retry link, no iframe, no hint |
| 3 | true | ready | loopback | iframe = admit url, no hint, no link |
| 4 | true | ready | not loopback | refused text, no iframe |

**UDRAW-DT-03 the session controls** (managed?, targets → header, row menu)

| Rule | managed | targets | header | row menu |
| --- | --- | --- | --- | --- |
| 1 | no | 0 | nothing | no Fishball item |
| 2 | no | 1 | one Hand over button | one Hand over item |
| 3 | no | 2 | "Handover to…" dropdown | two Hand over items |
| 4 | yes | any | managed-by + Take back | Take back item |

## State transitions

**UDRAW-ST-01 one session's control** (#1 is tested as UDRAW-UC-02 main, #2 as UDRAW-UC-03 main) — #1 Unmanaged –Hand over (confirm)→ Managed(P): mark, Take
back; #2 Managed(P) –Take back→ Unmanaged: Hand over back; #3 Unmanaged –another tab hands over
(backend change)→ Managed, no reload; #4 Hand over dialog –cancel / never confirmed→ no POST.

**UDRAW-ST-02 a target's light (HAND-ST-02 #1, 2, 3, 5, 8)** — #1 not listed –paired→ listed, red;
#2 offline –listens→ green; #3 online –disconnects→ red, row stays; #4 listed –disabled→ removed;
#5 listed –renamed→ new label; all without a reload.

**UDRAW-ST-03 the prompt** (also covers UDRAW-UC-04 A2–A4 and UDRAW-BVA-02) — #1 None –notify→ Shown(1); #2 Shown(1) –notify→ Shown(2), new text;
#3 Shown –click→ None (POST dismiss); #4 None –notify→ Shown(1); #5 Shown –window opened→ None.

**UDRAW-ST-04 the contribution** (#1–#3 are tested as UDRAW-UC-06 main and A1) — #1 loaded → three tools; #2 embed-UI disabled → none, latch and
notice reset; #3 re-enabled → three; #4 the connector row disabled → none; #5 the connector row
loaded after embed-UI → three.

**UDRAW-ST-05 the window follows the child** — #1 failed (state tag, link) –child becomes ready→
iframe, no reload (UIM-UC-01 E1, amended by #77: the retry itself is on the instance's page).

## UI-POLISH-D (polish-cases.mjs)

Written from the UI-POLISH-D requirements relayed 2026-11-18 (and the developer's notes of that day:
the window's fish glyphs are decorative and carry no `data-fishball-mark`; the bubble sits level
with the fish's top). One test per row; ids `UIPD-DRAW-*`.

| Id | Technique | Rows |
|---|---|---|
| UIPD-DRAW-HINT | EP (language) | en / zh: no instance → lead `noInstanceTitle` ("Fishball isn't running here" / "Fishball 不在这里运行") above the unchanged hint `[data-fishball-no-instance]`; a decorative fish glyph; no `data-fishball-mark` in the window; not the warning icon |
| UIPD-DRAW-NOTREADY | EP (K3 not-ready state × language) | each not-ready state in en, plus failed with code in zh → lead "Fishball isn't ready (<state words>)." / "Fishball 尚未就绪（<state words>）。" above "State <code>state</code>" (and "Code <code>code</code>" when there is one); the state tag holds a StateDot before its words |
| UIPD-DRAW-CHROME | UC | the ready window's header: a decorative fish before "Fishball"; the ready tag's StateDot; Refresh keeps its word and has a refresh icon |
| UIPD-DRAW-PLACE | ST / EP | No fish on the page → `corner`, left = bottom = 16; the bubble stays a button in a `role=status` region with its hooks and aria-label. Live positioning now runs under RFC-UI07. |

## UDRAW-VIS — host snapshot EventSource lifecycle (visibility-cases.mjs)

| Row | Action and observable result |
|---|---|
| EP: visible / visibility unsupported | Mount the sidebar fish and notice overlay. Both render a live backend notice from one snapshot source. |
| DT: initially hidden | Mount both components in the background: no source. Change the backend, reveal: the notice appears and there is one live source. |
| ST / BVA: one → zero → one | Hide, change the notice, show; repeat with a second notice. Each hide releases the socket; each reveal restores the latest notice and one shared source. A retired source's late message/error cannot replace that state or duplicate the connection. |
| ST: resumed, first snapshot delayed | Start with a notice and a managed session; replace the notice and take back the session while hidden. Before the held replacement frame arrives the old notice and Take back must not be actionable. Release it: new notice and Hand over are available. |
| ST: terminal error, still visible | Let reconnect run without prescribing the retry interval: one replacement stream and a subsequent backend notice delivered live. |
| ST: last unsubscribe → hidden → shown → remount | After a noninitial notice, unmount both consumers. Hidden changes and reveal do not open a source without a subscriber; the remounted overlay receives the latest notice. |
| ST: error → hidden → retry comes due → visible | A transport failure just before hiding does not open another connection while hidden; on reveal the current notice and a single live source return. The retry interval and catch-up mechanism are not prescribed. |

## R-FIX-CUI (cui-cases.mjs)

From the requirements relayed for R-FIX-CUI (2026-11-18; `.runtime/reports/review-x-dsh-connector-ui.md`
UI-01 marks, UI-06, UI-07). The FakeHandover's `parents` map resolves a child to its root as the real K3
service does (C-ROUTE's RFC-UI01 rows test that service); the page's chunk loads can be held and its
animation frames and window events are scripted (world.mjs). The header gets DSH's `useSessions` over
`{byId: {[id]: {id, origin: 'subagent', parentId}}}`.

| Id | Technique | Rows |
|---|---|---|
| RFC-UI01 | DT (header of child / grandchild / root × root managed × useSessions), ST | root managed → the child's and grandchild's headers show "Managed by Navigator" and Take back, no Hand over; Take back there → nothing managed, Hand over back; root unmanaged → Hand over in the child's header manages the root, the header turns to Take back; without useSessions the child's own id is used (Hand over, no "Managed by"); the root's header as before |
| RFC-UI06 | ST | window mounted while client.attention.js is held → no `opened`; the chunk registers → exactly one; rerenders → one; remount → two; a pending notice is cleared once the chunk registers |
| RFC-UI07 | ST, EP | bubble beside the fish; fish hidden (no new notification) → after one animation frame / one window `resize` → corner (16, 16); fish moved → beside it (right + 8, top); hidden → visible → beside again; while shown a resize listener and a queued frame; clicked away or unmounted → no listener, frames stop |

## DESIGN.md §28 (2026-11-20): the marks part left embed-UI

Hand over / Take back, "Managed by", the managed row mark and their rows (UDRAW-UC-02, UC-03, EP-04, EP-05, BVA-01, BVA-04, DT-03, ST-01 #3/#4, ST-02, RFC-UI01, ICON-DRAW-EP-01, U-WIRE HAND-UC-02 main 3) moved to packages/dsh-connector/tests/marks (moved-cases.mjs, with the new R1–R6 rows in cases.mjs). The page here now loads dsh-agent-connector's browser entry before embed-UI's; "nothing registered" rows count embed-UI's own registrations only; EP-02 no longer expects embed-UI in the marks seats; EP-07 row 1 also requires client.marks.js gone from embed-UI.

## Hosted page URL and sidebar row (hosted-page-cases.mjs)

The settings redesign (IMPLEMENTATION.md "Connector") and the single sidebar URL (PLAN.md H1–H6, U1–U8): the connector's UI
snapshot states the hosted Fishball entry as `hosted: {show, url}` (url = Override URL ▸ the current hosted entry's Quick
access URL offer, null for the local default; null without a hosted entry), which the shell follows live; embed-UI's YAML-only `remotePageUrl` is removed. The host world's quick access service states
the entry (`options.hosted`, `publishHosted`). Ids `HOSTED-PAGE-*`, `HOSTED-SHOW-*`.

| Id | Technique | Rows |
| --- | --- | --- |
| HOSTED-PAGE-DT-01 | DT (page hostname loopback? × hosted url) | rule 1: 127.0.0.1, localhost, [::1], tunnel, 127.0.0.2 (BVA) × url → the url (token query kept, fragment replaced) with #view=chat&lang=en, no admission, hidden until ready; rule 2: loopback × null → admission; rule 3: tunnel × url null / hosted null / not stated → admit POSTed, hostname refusal |
| HOSTED-PAGE-EP-07 | EP | the url's frame on a loopback page: no sandbox, not credentialless, `allow` clipboard-write *, no-referrer |
| HOSTED-PAGE-ST-02 | ST | window open on a loopback page (admission) and on a tunnel page (refusal): null → url → another url → null, followed without a reload |
| HOSTED-PAGE-FR-01, -ST-01, -EP-04, -EP-05 | EP / BVA / ST | the remote frame's readiness (origins, version, deadline, Open again), Refresh, language, the child becoming ready, zh, the services read failing |
| HOSTED-PAGE-EP-06 | EP | a hand-configured `remotePageUrl` on embed-UI's row is ignored (never framed or answered) |
| HOSTED-SHOW-ST-01 | ST | show false removes the Fishball sidebar row only (panel, Open Fishball and Hand over stay); true brings it back |
| OPEN-WINDOW (open-window-cases.mjs) | DT, EP | Open in new window: present on the hosted row framing a url (loopback en, tunnel zh: label and lang) and on quick access rows (also without credentialless); absent on the admission, the hostname refusal, a child not ready and the hint; a click calls window.open(src, _blank, noopener,noreferrer) once |

## A restart under an open window (restart-cases.mjs, restart-recovery-cases.mjs; restart-window.mjs)

From the lead's requirements of 2026-12-22. The hosted child normally listens on a new port after each restart, and a page
whose document is hidden does not poll, so it can miss a whole restart and keep an iframe on the dead port under a tag that
says running. K3 `generation()` names the launch that is ready now (null while none is, absent on an older locator); GET
`child/status` re-serves it as `generation`. The fake child (world.mjs `createChild`) starts a new launch at each change into
`ready`; `restart()` plays a whole restart. The page's timers, polls included, are virtual (frame-ready-cases.mjs `windowView`,
`polls`); a replaced iframe is told apart by its browsing context, as the hosted URL is the same before and after. Ids `RESTART-*`.

States of a page with a shown frame: *shown* –hidden→ *away* –shown→ *checking* (no fresh status answer yet) → *shown* (same
launch), *replacing* (another launch: admission, load, until the new frame's own frame-ready) or the child's not-ready state.
The tag says `ready` in *shown* only (never in *away* either, as the browser paints the hidden tree first on show; every hidden
period played by `away()` checks it, and that the hidden page sends no request), and while a frame of the window's first launch
loads (first open, Refresh, language): a page of any other launch needs its own frame-ready first (the lead, 2026-12-22, after
the code review). Until then it says exactly `loading`, or `failed` once that page could not be opened or did not load in time.
Each row asserts the exact state it settles in, besides that no commit on the way claimed `ready`.

| Id | Technique | Rows |
| --- | --- | --- |
| RESTART-ST-01 | ST, BVA (restarts), EP (address) | hidden –1 / 3 restarts→ shown, and a second round, for the one-time admission and for a hosted URL: a fresh iframe at the current address, one admit POST (none for the URL), concealed until its own frame-ready, then ready and steady; the same port (generation only); the first page not shown before the hide; a status read of the old launch in flight at the hide, shown again before its own time limit: one fresh read |
| RESTART-ST-02 | ST, BVA (time hidden) | no restart, hidden for no time and for 30 intervals: the same iframe in every commit, no admission, ready again (both addresses) |
| RESTART-TAG-01 | ST, EP (the first answer) | on show the status answer pending (both addresses), failing, never coming: not ready, the iframe stays, the could-not-check warning when unreadable; then ready. Unreadable first, the restart in the next answer: replaced once, never ready before its frame-ready |
| RESTART-TAG-02 | ST, BVA (deadline) | exactly loading while the replacement's admission is pending and while it loads (near-miss messages, 14999 ms), failed at the 15000 ms deadline, ready with its late frame-ready (both addresses); hidden again without a restart: the same replacement; with another restart: replaced again; ready only at the last one's frame-ready. The same however the restart was met: before the first page was ever shown, over an older locator that gained `generation()` with the restart (while hidden, and polled state by state), found starting on show, polled state by state, missed between two polls; and through Refresh and a language switch before the replacement loaded |
| RESTART-EP-01 | EP (state found on show) | starting, stopping, stopped, failed: its state, code and Retry link, no iframe; ready → one new frame. Stopping seen before the hide, ready on show: one new frame |
| RESTART-BVA-01 | BVA (cadence) | hidden for 60 intervals with a restart: no status and no admit request; on show one read at once, none at 999 ms, one at 1000 ms and per interval, never two in flight, also behind a slow answer; a window opened in a hidden page asks nothing before the first show |
| RESTART-ST-03 | ST | visible throughout: 30 steady polls change nothing (both addresses); a restart between two polls (other port, same port, hosted URL) is replaced at the next poll; a restart whose states the polls see gives one new frame (current and older locator); first open (also on a starting child), Refresh and language switch keep the tag ready, also Refresh after a recovery |
| RESTART-EP-02 | EP (the id is unknown) | an older locator: a restart while hidden changes nothing, no admission loop, ready again; the id null for a while, then the same id: the same iframe; null, then another id: replaced once |
| RESTART-EP-03 | EP | GET child/status: exactly `ok, status, target, generation`, the locator's id while ready, null in every other state and for an older locator, another id after each restart; no port, URL, ticket or entry key in the answer |

### A new launch's page that does not load (restart-recovery-cases.mjs)

From the lead's second round (2026-12-22, after the formal review: N1, N2, N3). A *replacement* is the page of any launch but
the window's first that has not sent its own frame-ready. How its admission ends, against any other page:

| Admission | A replacement | First open; Refresh or language switch of the launch already shown |
| --- | --- | --- |
| `hostname-refused` | the 127.0.0.1 text, `ready`, Refresh disabled | the same |
| lost: rejected, or no answer within 5000 ms | asked again 1000 ms later, `loading`; after 3 requests in all `failed`, the alert, Refresh enabled | one request, `ready`, the alert, Refresh enabled |
| any other answered refusal | final: `failed`, the alert, Refresh enabled | (as before) `ready`, the alert |
| admitted, no frame-ready within 15000 ms | `failed`, the recovery with Open again, Refresh enabled | `ready`, the recovery |
| admitted, frame-ready | `ready` | `ready` |

| Id | Technique | Rows |
| --- | --- | --- |
| RESTART-HOST-01 (N1) | DT, EP (page name, how the restart is met) | a tunnel name and 127.0.0.2, no hosted URL: hidden and shown without a restart; one and several hidden restarts, between two polls, seen state by state, each twice; the first admission lost and its retry refused |
| RESTART-LOST-01 (N2 a, b) | BVA (4999 / 5000 ms, 999 / 1000 ms, 1–3 losses), ST | rejected and unanswered × lost once, twice, every time; a visible page that met the restart between two polls or state by state; Refresh lost too (3 more by the same rule); given up, then another launch opens by itself |
| RESTART-LOST-02 (N2 c) | EP (code) | `not-ready`, `operation-failed`: one request; a refusal after a loss: two |
| RESTART-LOST-03 (N2 e) | ST | the retry due while hidden; the request in flight at the hide rejected, timed out, answered; hidden again and again (3 in all); another launch while hidden, before the retry is due (opened, lost too), with the old request still in flight; the child stopping before the retry is due |
| RESTART-LOST-04, RESTART-LATE-02 (N2 f) | DT | first open, Refresh, language switch, Refresh before the first page loaded, Refresh after a recovery × rejected, unanswered, 14999 / 15000 ms: one request, no retry, exactly ready |
| RESTART-LATE-01 (N2 d) | BVA, ST | both addresses × Refresh, Open again after the deadline; the deadline passing while hidden, then the late frame-ready |
| RESTART-KEEP-01 (N3) | DT (where × reload × which comes first) | after a hidden restart and between two polls, Refresh and language switch got the new launch's page before the status named it, frame-ready or status first: the same iframe in every commit, one admission; loaded but the status not fresh: not ready; a page of the old launch is still replaced, also when its answer comes late |
| RESTART-KEEP-02 (N3) | EP (no id) | an older locator; an answer that cannot name its launch; another restart during the admission: the current launch's page, at most one more admission, then 30 quiet polls |
| RESTART-EP-04 | EP | POST child/admit: exactly `ok, url, generation`, the id the status names; null when the launch changed or stopped during the admission, cannot be told, or the locator is older; nothing of the child's address or credentials outside the url; refusals as before |

Not decided by the requirements, so not asserted: the tag over an older locator while a frame loads after a restart whose states
the page saw; what the window draws in place of the old iframe while the replacement is admitted; an answered failure without a
JSON code (a proxy's own 502 page); at which moment within one interval after the show a waiting retry is sent.

Retired: HOSTED-PAGE-LOOPBACK (the browser half has no loopback list since the single sidebar URL); remote-page-cases.mjs (REMOTE-EP-01…05, REMOTE-DT-01, REMOTE-FR-01, REMOTE-ST-01: the removed setting).

## The connected look (look-draw.test.mjs, ../layout/look-layout.test.mjs)

A principal's `appearances` entry as embed-UI draws it (docs/design/connected-look; lead, 2026-12-23): one tile with `data-fishball-agent-look` and
`data-fishball-agent-accent`, keyed by principal.

| Id | Technique | Rows |
|---|---|---|
| LOOK-DRAW-DT-01 | DT (seat × whose look) | hosted row and header; two quick access agents of one name, rows and headers |
| LOOK-DRAW-DT-02 | DT (look × light) | the tile stays the mark; dot, wag and label as with the fish; only the first quick access row is lit |
| LOOK-DRAW-EP-01 | EP | nine icons (all different) and eleven colours, live |
| LOOK-DRAW-ST-01…05 | ST | preset, drawing and an older Fishball's icon; reordered, renamed, moved; the row hidden; no instance (generic fish); offline |
| LOOK-DRAW-ST-06 | ST (hidden tab, stream dropped, stream closed × hosted, first, second agent) | the last look stays until the next frame |
| LOOK-DRAW-EP-02…04 | EP | tampered snapshots: no record → the fish, unknown icon → fishball, unknown colour → magenta, malformed geometry → fishball; no value of another type is converted (tag, attrs, viewBox, icon, colour; a drawing's iconColor of another type is no colour); prototype-named principal keys; no received text, no error |
| LOOK-LAYOUT-DT-01…04 | DT, in Chromium over a real DSH, light and dark | sizes (16 / 18 / header 18, glyph ⅔), surface, ink and eye; rest / hover / selected rows and :root as without a look; unread and important; both window headers |
| LOOK-FIRST-DT-01 (look-first-cases.mjs) | DT (row, header × the first snapshot) | a page loading: an empty seat, then the look, an older Fishball's drawing or the fish; every render recorded, nothing else ever drawn |
| LOOK-FIRST-ST-01…05 | ST | the stream closed for good before a frame (the fish at once), retried or malformed (still waiting); a page loaded hidden; no instance (generic fish at once); a shell later than the shared store's frame; quick access rows |
| LOOK-FIRST-BVA-01, -ST-06…08 | BVA, ST on a manual clock | the empty seat's 5000 ms of visible time (4999 / 5000; a hanging and a failing stream; opened hidden; hidden meanwhile), the look after it, nothing after the first snapshot, the unmount or the unload; a window opened later |
| LOOK-LAYOUT-ST-01 | ST, in Chromium over a real DSH | an older offline hosted entry first in the list: the hosted row and open window keep name and tile while the Fishball is away and back |
| LOOK-LAYOUT-ST-02 | ST, in Chromium over a real DSH | the page refreshed with the stream held at first: empty seats of 16 / 18 / 18 px, then the look in the same place; every DOM change recorded |
| LOOK-LAYOUT-ST-03 | ST, in Chromium in real time | the hanging stream reaches the limit: the fish in the same place, then the look |
| LOOK-LAYOUT-ST-04 | ST, in Chromium | a stream refused while the page loads: the fish no later than the limit, then the look |
