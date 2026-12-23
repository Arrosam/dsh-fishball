# Connector tool overrides: name shadowing

Owner spec (2026-12-10): "Connector 的 override 功能只要做到 connector 发现注册上来的工具有和自带工具重名的，就只暴露最后注册的同名工具就行了。然后其余的工具都不会被暴露。而 watchdog 的新建会话的功能会原版启动会话的功能+额外启动 watchdog"

> **Removed (the owner, 2026-12-22).** `dshConnectorToolOverrides`, its name shadowing and the Tool overrides
> tab are gone from the connector, with `dshConnectorSessions`: `dsh-connector-watchdog`, their only consumer,
> was removed the same day. There is no replacement ([release note](<../../releases/unreleased.md>)). Everything
> below is history.

This replaces the v1 design (wrap / replace / stages around a built-in tool's body, owner switches
`disabledOverrides`; shipped in v1.2.0-alpha.1, removed). The full design and its decisions are
[override-name-shadowing](<../override-name-shadowing/ARCH.md>) (PLAN, ARCH, UI).

## Rule

- A plugin registers a tool under a built-in (K1 core) tool's **bare** name through
  `dshConnectorToolOverrides` (`apiVersion: 2`, `register(definition) → dispose`, a K2
  `ContributedTool`; contract `host-services/overrides.d.ts`). K2 `dshConnectorTools` stays frozen.
- Of all tools of one name, only the **last registered live** one is exposed: listed in the
  built-in's slot of `tools/list` and reached by `tools/call` of that name. The others, the
  built-in included, are not exposed. With no live registration the built-in is exposed.
- Shadowable: every K1 core tool but `pair` (the authentication bootstrap, the only tool a
  pair-only caller sees). Any other bare name is `tool-invalid`. One live registration per plugin
  and name (`tool-exists`).
- "Last" is a connector-wide registration sequence: a re-registration (reload, Watchdog's settings
  re-apply) is newest. When the exposed one leaves (dispose, unload, reload, quarantine) the next
  newest live one, else the built-in, is exposed again, with `notifications/tools/list_changed` and
  an info log line `tool <name> served by <namespace | built-in>`.

## Where it lives

- Shadows are registrations of the contribution registry (`src/contrib/registry.js`), so a shadow
  has its package's identity, namespace claim, lifetime, in-flight bound and quarantine (shared with
  its K2 tools). `src/overrides` only provides the service.
- Dispatch (`src/mcp/tools/dispatch.js`): a full-power caller's core name goes to the exposed
  shadow if there is one (C-EXT's pipeline), else to the built-in. Routing is by name at call time.
- A shadow's call differs from a K2 call where it stands in for a built-in (ARCH §3.3): no
  argument-bytes cap; the built-in's folder advice on an input refusal; K1 refusal codes answered as
  they are; a withdrawal drains running calls instead of aborting them (connector unload still
  aborts); a timeout answers `contributor-failed` but is counted only if `execute` then fails.
- The connector does not check that a shadow stays compatible with the built-in.

## Owner view

The connector settings page's Tool overrides tab is read-only: one group per shadowed built-in
name, plugin rows newest first, then Built in; exactly one row Active, others Shadowed or
Quarantined. No switches: control is the plugin's own setting (Watchdog's toggle) or disabling the
plugin. A saved `disabledOverrides` is inert.

## Watchdog

- `superviseAllStarts` ("Supervise new sessions", default on). While on and a model is set,
  Watchdog registers its own `session_start`: `dshConnectorSessions.start` in full (same schema
  check, payload rules, start, manage) plus a brief before the first message, purpose = title and
  message (500 code points), no scope. Input `startInput`; output `startOutput` plus `supervised`;
  description `startDescription` plus one Watchdog sentence. A start refusal passes through with its
  K1 code; an empty derived purpose starts the session unsupervised (logged).
- No recursion: `dshConnectorSessions.start` is not a tool call. `watchdog_session_start` and
  Fishball core call it directly, so their sessions are briefed once, with the caller's purpose.
- Off, no model, or an older connector: nothing registered, the built-in is exposed.

## Side defect: checkTurn after watchdog_session_start

`session_start` marks its new root as tracked work (`routing.manageWork` with the caller's
credential generation); `session_read` `checkTurn` and `turn-finished`'s `assignment` need it.
`dshConnectorSessions.start` used the plain `managed.manage`, so a Watchdog-started session had no
work assignment and `checkTurn` answered `current: false`. The plugin start now makes the same
work assignment, with the principal's current credential generation.
