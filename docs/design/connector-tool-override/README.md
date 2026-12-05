# Connector tool overrides

Owner decision (方案 B): a plugin may hook any built-in connector tool, not only `session_start`.
Watchdog is the first user: it can brief every session started with `session_start`.

## Boundary

- Built-in tools are K1 `TOOLS` (`session_start`, `session_read`, `inbox_poll`, `pair`, …).
  Contributed (namespaced) tools are not hookable: they already belong to a plugin.
- The MCP contract does not change: `tools/list`, names, input and output schemas stay K1's.
  Dispatch steps 1–4 (name, input schema, payload rules) and 6 (output schema) run as before; the
  hooks sit at step 5, around the tool body.
- K2 (`dshConnectorTools`) stays frozen. Overrides are a separate host service,
  `dshConnectorToolOverrides` (`apiVersion: 1`, `override(definition) → dispose`), contract in
  `host-services/overrides.d.ts`. It identifies the caller like K2 (the loader entry's package).
- The plugin-facing `dshConnectorSessions.start` is not a tool call and is never hooked, so
  `watchdog_session_start` and a session_start hook cannot both brief one session.

## Definition

```
override({
  tool: 'session_start',                       // a K1 core tool name
  before?(args, call) → args | undefined       // wrap: adjust the arguments
  after?(answer, call) → answer | undefined    // wrap: adjust the answer
  replace?(args, call, next) → answer          // replace the body; next(args) runs the built-in
  stages?: { afterManaged?(input, call) }      // a tool's own inner points (below)
  failure?: 'open' | 'closed'                  // default 'open'
})
```

- `call` is `{tool, args, principal: {key, name}, signal}`. `answer` is the tool's structured
  answer (`{ok: true, …}` or `{ok: false, code, …}`); `undefined` keeps the current value.
- `replace` excludes `before`/`after`; a definition with none of the hooks is invalid.
- Stages are inner points only the built-in body can offer. `session_start` offers `afterManaged`
  (`{sessionId, managed}`), awaited after the session is managed and before its first message.
- Refusals (thrown `ToolContributionError`): `override-invalid`, `override-exists` (one override
  per plugin and tool), `contributor-unidentified`, `registry-closed`.

## Ordering and ownership

- Override id: `<plugin namespace>:<tool>`. A plugin owns its overrides; they end with the fiber
  that registered them (unload, disable, reload), with the disposer, or with the connector.
- All overrides of a tool are ordered by namespace (code-point order), never by load order.
- `before` hooks run outer → inner in that order; then the body; then `after` hooks inner → outer.
- The body is the first enabled `replace` in that order, else the built-in. Other replacements of
  the tool are listed as shadowed and take over when the first is disabled or gone.
- Stages of every enabled override run in namespace order.

## Validation and isolation

- Arguments a `before` hook returns are checked again against the K1 input schema and payload
  rules; an answer a hook or replacement returns must fit the K1 output schema.
- A hook fails when it throws or rejects, exceeds the hook timeout (K2's
  `TOOL_LIMITS.ceiling.timeoutMs`, so a hanging plugin is answered before DSH's MCP client gives
  up), returns a value that fails the checks above, or calls `next` twice.
- `failure: 'open'` (default): the failing step is skipped. `before` keeps the previous arguments,
  `after` the previous answer; a failed replacement answers the built-in's result if `next`
  already ran, else the built-in runs. `failure: 'closed'`: the call answers `operation-failed`.
- A stage failure is logged and never blocks the body, whatever the policy: by then the session
  exists, as with `dshConnectorSessions.start`'s `afterManaged`.
- Each failure is logged once per override and kind, with codes only (no arguments or answers).

## Loop protection

- `next` runs the inner body at most once per call.
- Code running inside a hook carries an async-context mark. A core tool reached in-process from
  inside a hook runs without overrides. (A plugin that loops back over HTTP cannot be seen by this
  mark; that loop is the plugin's own fault.)

## Owner control

- Setting `disabledOverrides` (list of override ids, live). A disabled override is skipped.
- The settings page lists every registered override and every disabled id with its plugin, tool,
  mode and state (`active`, `shadowed`, `disabled`), each with an on/off switch.

## Watchdog

- Settings `superviseAllStarts` (default off) and `defaultScope` (default empty).
- While on (and Watchdog is enabled), Watchdog registers a `session_start` override with the
  `afterManaged` stage only: a managed session is briefed for its manager with purpose = title and
  message, shortened, and scope = `defaultScope`. A refused brief (for example `conflict`) changes
  nothing. Off: no override is registered.

## Side defect: checkTurn after watchdog_session_start

`session_start` marks its new root as tracked work (`routing.manageWork` with the caller's
credential generation); `session_read` `checkTurn` and `turn-finished`'s `assignment` need it.
`dshConnectorSessions.start` used the plain `managed.manage`, so a Watchdog-started session had no
work assignment and `checkTurn` answered `current: false`. The plugin start now makes the same
work assignment, with the principal's current credential generation.
