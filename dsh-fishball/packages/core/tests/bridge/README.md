# fishball-core tests: bridge

Core's façade over a target's link (F-FACADE, `src/bridge/`): which connector tools Fishball's model is
offered and under which names (K2 `EXTERNAL_NAME`: `.` → `__`, 64 characters, refused names logged
once, link-owned tools and the attention signal withheld from the model), the call order (link down → `disconnected`, not listed →
`unsupported-operation`, the X19 gate, the image gate), X12 `bridge(pluginId, ops)`, X8 attention,
`present(event)`, the contributed-tool count, and `attachment_read` shown as a DSH image (RFIX-F13).
Entry [../bridge.test.mjs](<../bridge.test.mjs>).

| file | rows |
|---|---|
| [cases.mjs](<cases.mjs>) | EXT-UC-02 A3, EXT-UC-04 A1, EXT-DT-03 E6/E8 (Fishball side), F-FACADE EP/DT/ST/BVA, K2-AMEND-1 |
| [project-work.mjs](<project-work.mjs>) | PROJWORK-BRIDGE: a Project scope's session_stop, session_release and sessions_list (PS1-WORKER C1) |
| [role-tools.mjs](<role-tools.mjs>) | PS1W-BRIDGE: a Task scope's tools (C2), main's offer and order gate (C3), the unchanged X12 client |
| [rfix.mjs](<rfix.mjs>) | RFIX-F13-EP-01, -BVA-01, -DT-01 |

## How it is observed

[world.mjs](<world.mjs>), one class per level: `FacadeWorld` (the façade over the fake link, mounted into a
recording registry: present, attention, X12, the count, the programmatic attachment caller);
`AgentFacadeWorld` (a real DSH of the current version, tools, agent loop, sessions, running the Fishball agent
with a fake model that records the tool schemas it is offered and can call one tool); `EventsFacadeWorld`
(also core's real events module, the events area's `WAKE_CONTRACT.immediate`, for EXT-UC-02 A3). Core's
link is [fakes.mjs](<fakes.mjs>) (its public API, K1 shapes). The connector's tool list comes from
`fishball-test-helpers/connector-contract/mcp-schema` restricted to core's own `MCP.tools`
(`connectorTools`, ../support/targets-oracle.mjs); K2 values from `…/connector-contract/tools`. One static
row (K2-AMEND-1 static) reads core's own `src/bridge/*.js` for a restated `'__'` literal.

## Not ported

- EXT-DT-03 E6 / E8 (end to end): `todo` for X-REMOTE, two DSH processes with the real connector and its
  contributors; the connector left this repository in 6b7c53bf.
- F-FACADE BVA 'count in status': a `todo` for F-STATUS; the status area checks the forwarded
  `contributedTools` (MULTI-STATUS-EP-01).
- MODEL 'browser page reload…' was attributed to this suite by the baseline's ambiguous matcher; it is
  fishball-ui's model-dialog todo, not a bridge row.

## Merged rows (R3 slimming, 2026-12-05)

Each merged row keeps every ID it covers in its name:
- EXT-UC-02 A3, A3 (other registration), A3 (intercepted partition) and post (one wake): one world, one event
  per partition; a delivery that must not wake waits a 300 ms spell after intake settled it, not 3 s.
- EXT-UC-04 A1 / main 2 (core side) are X8 rules 1 and 4; F-FACADE EP names (Q-8) is EXT-DT-03 E8;
  F-FACADE EP call (contributed, link up) is K2-AMEND-1 EP 4; F-FACADE BVA model name 64 and EP refused name
  (over 64 (65)) are K2-AMEND-1 BVA 64 / 65 (65 also re-lists and is still logged once); F-FACADE EP call
  (contributed tool, link down) is the first step of F-FACADE ST link down → up.
