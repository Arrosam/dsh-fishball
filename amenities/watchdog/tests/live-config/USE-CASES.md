# dsh-connector-watchdog: live settings

Black-box cases for R2 (every user setting `.volatile()`, type/default/bounds/description kept) and
R3 (a live settings change re-applies Watchdog: the patrol uses the current
`minCheckIntervalSeconds`, a stored unpaused brief is re-armed with it), relayed by the lead on
2026-11-22, and the row surface the implementer relayed the same day. `index.js` and
`src/config.js` were not read. Each test name is `<case id> <row> [SDK x] <title>`; the suite runs on
DSH 0.2.1-rc.5, 0.2.2-rc.1 and 0.2.2-rc.3.

## World ([world.mjs](<world.mjs>))

- The real row, bound to the SDK under test, mounted as a loader row on the SDK's real cordis +
  cordis-plugin-loader; a settings change is `loader.update(id, {config})` (what DSH's settings
  service commits).
- Root services: `sessionController` (required, unread), `profileContext` over a temp home (briefs.json),
  fake `dshConnectorSessions` (the fixture principal manages every session; `read` records its call and
  answers no messages; `stop` records) and `dshConnectorTools` (records the registered tools).
- node:test MockTimers on setTimeout and Date. A patrol is one recorded `sessions.read`.
- The served namespace: DSH's own `dsh-settings` `SettingsForms.describe()` over a scripted
  configEditor with one running entry of the row's Config ([settings-schema.mjs](<../../../../dsh-connector/packages/dsh-connector-test-helpers/src/dsh/settings-schema.mjs>)).

## Use case

Fishball has briefed Watchdog on a session; the user opens dsh-connector-watchdog on the umbrella's
plugin page and changes the patrol interval. The change applies at once: the next patrol comes one
new interval after the change, without a DSH restart and without remounting the row.

## Cases

| Id | Technique | Rows | What it proves |
| --- | --- | --- | --- |
| WD-LC-SC-01 | EP | order, model, one per limit field | `model` (volatile object `{provider, model, reasoningEffort}`) followed by the five natural limit fields, in order, with defaults, bounds and descriptions, then `superviseAllStarts` (volatile boolean, default true); no `defaultScope` field |
| WD-LC-BVA-01 | BVA | one per field | min and max accepted, min−1, max+1 and a fraction refused, unset → default |
| WD-LC-SC-02 | EP | 1–2 | DSH's settings service serves the namespace with `model`, all limit fields, `superviseAllStarts` (true when unset) and the user layer; a profile that stored `defaultScope` and `superviseAllStarts: false` is served `false` and no `defaultScope` |
| WD-LC-SC-03 | ST | false, true, unset | a stored `superviseAllStarts` carries over: false stays off, true stays on, unset reads on (the owner, 2026-12-09) |
| WD-LC-SC-04 | EP | "", blank, a scope | a config with a leftover `defaultScope` parses without throwing and the leftover is inert: the stored switch keeps its value and DSH's settings service serves exactly the schema's fields, without it (revised 2026-12-10: whether the parsed object keeps the key is not asserted; schemastery keeps unknown keys). No effect on briefs: WD-OVR-UC |
| WD-OVR-DT | DT | 15 | `superviseAllStarts` (on / off / unset; a stale `defaultScope`) × model × `dshConnectorToolOverrides` (v2 / none / v1 / v3) × `dshConnectorSessions` members (start, startOutput, startDescription) × `dshConnectorTools` (v1 / none / v2) × `register` refusing → Watchdog's own `session_start` registered (name, description = startDescription + a Watchdog sentence, input = startInput, output = startOutput + required boolean `supervised`) or not; an older connector, another tools version or a refusal is logged; no error; Watchdog's own tools unaffected ([override-registration.test.mjs](<override-registration.test.mjs>), docs/design/override-name-shadowing ARCH §4.1) |
| WD-OVR-ST | ST | live switch, model cleared | unset (registered) → off (disposed) → on → unset (one registered) → off, live on the same fiber; the model cleared disposes it |
| WD-OVR-UC | UC | 3 | the registered `session_start` starts for the caller with the args unchanged and briefs it (purpose `<title>\n<message>` trimmed, scope `""`), answering the start's fields + `supervised: true`; a start refusal answers verbatim; with it registered, `watchdog_session_start` starts once and briefs once with its own purpose and scope |
| WD-LC-ST-01 | ST | 1–4 | armed(600) → change(900) → patrol 900 s after the change, not at 600; then every 900 s; a shorter interval too; same fiber, tools and brief kept |
| WD-LC-EP-01 | EP | 1–2 | the read bounds changed live reach the next patrol; defaults 1740 s / 8 / 8192 (when a model is configured) |
| WD-LC-BVA-02 | BVA | 1–5 | live 60 and 86400 applied; 59, 86401 and 600.5 refused (old interval stands, row active) |
| WD-LC-DT-01 | DT | 1–3 | stored unpaused brief re-armed, stored paused brief not; a brief paused before the change stays unarmed and resumes at the new interval; no brief → nothing armed |
| WD-LC-MODEL-01 | EP/DT | 5 | empty / incomplete / whitespace `model` keeps Watchdog disabled (row stays active for settings, no tools, no delegate, no patrol even with stored brief) |
| WD-LC-MODEL-02 | ST | 1 | live toggle via `model`: unset → set enables (tools, delegate, stored brief armed) on the same fiber; model switch keeps Watchdog active; set → unset disables cleanly on the same fiber |
