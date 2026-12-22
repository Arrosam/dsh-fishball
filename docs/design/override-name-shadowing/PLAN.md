# Connector override as name shadowing — Stage 1: feasibility and plan

> **Removed (the owner, 2026-12-22):** the feature this document designs is gone from the connector, and so is its
> only consumer, `dsh-connector-watchdog` ([release note](<../../releases/unreleased.md>)). Kept as history.

Status: **plan only** (stage 1 of the feature-dev flow). Nothing here is implemented.
Base: `staging` at `994da392` (feat/watchdog-single-toggle merged).

## 0. The owner's spec (2026-12-10, verbatim)

> Connector 的 override 功能只要做到 connector 发现注册上来的工具有和自带工具重名的，就只暴露最后注册的同名工具就行了。然后其余的工具都不会被暴露。而 watchdog 的新建会话的功能会原版启动会话的功能+额外启动 watchdog

Read as two mechanisms:

1. **Name shadowing (connector).** When a plugin registers a tool whose name equals a built-in
   connector tool, the connector exposes only the **last-registered** tool of that name. Every
   other tool of that name, the built-in included, is not exposed (not in `tools/list`, not
   callable).
2. **Watchdog's session_start (Watchdog).** While "Supervise new sessions" is on, Watchdog
   registers a tool named `session_start` whose behaviour is the original session_start in full
   **plus** starting Watchdog supervision (auto-brief: purpose = title + message, no scope — the
   A-approach semantics already merged). Off: no registration; the built-in is exposed.

## 1. What is on staging today (994da392)

| Piece | Where | What it does |
|---|---|---|
| Override service `dshConnectorToolOverrides` v1 | `dsh-connector/packages/dsh-connector/src/overrides/{index,table,chain,definition,constants}.js`, contract `host-services/overrides.d.ts`, design `docs/design/connector-tool-override/README.md` | wrap (`before`/`after`), `replace` (with `next`) or `stages` around a K1 core tool's **body**. Name, schemas and `tools/list` stay K1's. Ordered by namespace, not load order. Owner switches: setting `disabledOverrides` (ids `<namespace>:<tool>`). |
| Dispatch hook | `src/mcp/tools/dispatch.js` `callCore` step 5 → `overrides.run(...)`; `builtIn` port (`body`/`accepts`/`fit`, i.e. `shaped`/`envelope`) | the chain runs after K1 input/payload checks and its answers are checked against K1's output schema. |
| Stage point | `src/mcp/tools/handlers.js` `[TOOL.sessionStart]` passes `stages.afterManaged` into `startManaged` (start.js); `TOOL_STAGES` in `src/mcp/tools/constants.js` | the only inner point any tool offers. |
| Wiring / owner view | `src/wire/index.js` (`createToolOverrides`, `settingsState().overrides`), `src/settings/*` (`disabledOverrides`), `client.js` `OverridesTab` ("Tool overrides" tab, switch per row), `client.settings-kit.js` copy | |
| Watchdog's use | `amenities/watchdog/src/supervise-all.js` `startOverride` (an `afterManaged`-only override that calls `watchdog_brief` with `derivedPurpose(args)` and no scope); `index.js` registers it in its own `ctx.inject([dshConnectorToolOverrides])` sub-scope; `src/config.js` `superviseAllStarts` (default **on**) | every session started via the connector's `session_start` is briefed after it is managed, before its first message. |
| Watchdog's explicit start | `src/tools.js` `startRow` + `src/commands.js` `sessionStart` → `dshConnectorSessions.start({principalKey, args, afterManaged})` | `dsh-connector-watchdog.watchdog_session_start` (purpose required, scope optional). Fishball core's persona names it (`dsh-fishball/packages/core/contracts/constants.js` `WATCHDOG.tools.sessionStart`, `src/persona.js:51`). |
| Settings card | `client.amenities.js` (`superviseAll: 'superviseAllStarts'`, default true), copy `cn.wd.superviseAll` | "Supervise new sessions"; help text already says sessions started in DSH and handed-over sessions are not covered. |

Release status: the v1 override service and `superviseAllStarts` (then default off, plus
`defaultScope`) shipped in **v1.2.0-alpha.1** (`c9eb1ccb`, `889f7628`). The single toggle
(`5942fac0`…`994da392`) is on staging only.

## 2. Feasibility

### 2.1 Mechanism 1 — registration-time name shadowing: **feasible, but it is a contract change, not a tweak**

Why it cannot happen with today's registration path:

- K2 `dshConnectorTools.register` always publishes `<namespace>.<local>`
  (`tools/names.js` `publicNameOf`, `NAMESPACE.separator = '.'`). Watchdog's tools are
  `dsh-connector-watchdog.watchdog_brief` etc. `tools/constants.js` says it outright: "Core
  tools need no [reserved] entry: every contributed name contains the separator and no core tool
  name does." So a contributed tool **can never collide** with a built-in today, and two plugins
  can never collide with each other (namespaces are claimed per package, `registry.js` `admit`;
  a same-package duplicate is `tool-exists`).
- `dispatch.js` `populate` routes `CORE.get(name)` first and never asks C-EXT about a core name;
  `tools/list` is `[...TOOLS, ...contributions.list()]`.

So shadowing needs (a) a way for a plugin to register under a **bare built-in name**, and (b) a
name-resolution step in dispatch. Both fit cleanly on existing parts:

- **Registration** — rework `dshConnectorToolOverrides` into **apiVersion 2** with one member
  `register(definition) → Dispose`, where `definition` is a K2 `ContributedTool` whose `name`
  must be a K1 core tool name and is published verbatim. It is backed by C-EXT's existing registry
  (`src/contrib/registry.js`): same caller identity (Cordis tracker / loader entry), same
  `defineTool` validation, lifetime bound to the registering fiber, quarantine, in-flight
  tracking and coalesced `notifications/tools/list_changed`. K2 `dshConnectorTools` stays
  frozen (R-EXT-11), and plugins feature-detect by `apiVersion`.
- **Resolution** — the registry keeps, per core name, a stack of shadow registrations ordered by
  a registration sequence number. The **exposed** tool for a core name is the newest *visible*
  shadow (visibility = registry.js `isVisible`: not disposed, fiber live, activation current
  and not quarantined, registry open); with none, the built-in. `dispatch.js` `populate`:
  `tools/list` substitutes the exposed entry in the core tool's slot (order unchanged);
  `tools/call` of a core name with an exposed shadow goes to `contributions.call` (C-EXT
  pipeline, calls.js); otherwise `callCore` as today.
- **Fallback is automatic**: when the exposed shadow is disposed, its plugin unloads/reloads, or
  it is quarantined, the next-newest visible shadow — or the built-in — is exposed again, with a
  list-changed notification. This is exactly "only the last registered is exposed" while still
  degrading safely.

What the spec's "last registered" means in edge cases (recommended reading, see §4 Q2): a plugin
reload re-registers, so it becomes the newest; load order across DSH restarts decides the winner
when two plugins shadow the same name.

What breaks or changes (must be handled, see §4):

1. **Refusal vocabulary.** A contributed call may answer only its declared `codes` plus K2
   `SHARED_CODES`; anything else becomes `operation-failed` (calls.js `shape`). A
   contributor may not declare a `CALL_CODE` (`invalid-arguments`, …). The built-in
   session_start answers K1 codes such as `invalid-arguments` (payload rules, folder advice) —
   a shadow passing `dshConnectorSessions.start`'s refusal through would degrade them to
   `operation-failed` (today's `watchdog_session_start` does exactly that: integration case
   WD-L13). → A shadow of core tool *T* must be allowed to answer *T*'s K1 refusal codes, with
   their message (redacted/cut as today).
2. **Input refusals.** C-EXT step 3 checks the shadow's own `inputSchema` with the same
   `argumentsRefusal` as core tools, but without session_start's `FOLDER_ADVICE` (dispatch.js
   `folderAdvice`). Payload-rule refusals still happen inside `dshConnectorSessions.start`
   ("the same schema check, payload rules and start", sessions.d.ts) and come back as K1 codes —
   covered by item 1. Folder advice on a *schema* refusal needs the shadow path to apply the core
   tool's `advice` hook too (one-line reuse of `folderAdvice(name)`).
3. **Timeout and quarantine.** Contributed calls are capped at 30 s (`TOOL_LIMITS.ceiling`); a
   timeout answers `contributor-failed` and counts toward quarantine, while the session that
   `sessions.start` was creating may still be created. The built-in has no such cap. A
   non-idempotent start answered "failed" invites a duplicate start. → See §4 Q5.
4. **Withdrawal mid-call.** A withdrawn registration's in-flight calls are aborted with
   `tool-withdrawn` (registry.js `removeWhere` → `abortCalls`). Watchdog's apply re-runs on
   **any** live setting change (`runWithSettings`), which re-registers its tools; a start in
   flight at that moment answers `tool-withdrawn` though the session exists. → See §4 Q4.
5. **Pair-only callers** see only `pair` (`PAIR_ONLY`). If `pair` were shadowable, a plugin
   would sit on the authentication bootstrap. → See §4 Q3.
6. **Output schema.** K1's session_start advertises a `oneOf` success/refusal schema; a shadow
   advertises its own data schema wrapped by `advertisedOutputSchema` (registry.js), which
   refuses a data schema declaring `ok`. A drop-in shadow needs K1's success fields without
   `ok`. Today Watchdog reads `dshConnectorSessions.startInput`; there is no `startOutput`.
7. **The v1 override service becomes dead code.** Its only consumer is Watchdog
   (`git grep dshConnectorToolOverrides`). It shipped in v1.2.0-alpha.1. → See §4 Q1.

### 2.2 Mechanism 2 — Watchdog's shadowing `session_start`: **feasible, small, mostly reuse**

Everything needed exists:

- The original session_start in full = `dshConnectorSessions.start({principalKey, args,
  afterManaged})`: start.js's `startManaged`, shared with the built-in handler (handlers.js:
  "The start and its manage are start.js's, shared with dshConnectorSessions.start"), with the
  same schema check, payload rules, presets, and since `fe762a15` the same tracked-work
  assignment (`routing manageWorkNow`).
- Plus Watchdog = `commands.js` `sessionStart`, already briefing inside `afterManaged`
  (before the first message), with `supervise-all.js` `derivedPurpose` and `SUPERVISE_ALL.scope`
  as the brief's purpose and scope. The shadow's `execute` is that call with
  `purpose = derivedPurpose(args)`, no scope, and **no** `empty-purpose` refusal (a derived
  purpose may be empty when title and message are; the start must still happen — see §4 Q7).
- Input schema = `sessions.startInput` verbatim (no `purpose`/`scope`), so callers of
  session_start see no contract change.
- **No recursion**: the shadow's body calls the plugin start, which is not a tool call, so it
  never reaches the shadow again (the v1 async-context loop mark is not needed).

What it touches outside Watchdog:

- **Existing `session_start` callers** (Fishball over MCP, DSH-hosted agents via the connector,
  any paired client): same name, same input schema; answers gain `supervised`; description
  changes; `tools/list_changed` fires when the toggle flips. Routing is by name at call time, so
  a client with a cached list still reaches whichever tool is exposed.
- **Fishball core / `watchdog_session_start`**: unaffected. It calls `sessions.start` directly,
  not the `session_start` tool, so a Watchdog-started session is briefed once (with the
  caller's purpose and scope), never twice. The persona line "use watchdog_session_start instead
  of session_start" stays correct (it adds an explicit purpose and scope). No Fishball change.
- **DSH's own New session button** does not go through the connector: neither the old nor the new
  design supervises it. The settings help text already says so ("sessions started in DSH are
  not"). No change; listed so nobody expects it.
- **`watchdog_brief` text** (994da392/e2b1599f: "A session started with session_start while
  Watchdog supervises new sessions is already briefed … use watchdog_refine") stays true.

## 3. Module split for the development stage (one module = one dev session)

Order: M1 → (M2 ∥ M3) → M4/M5 tests (separate test subagents, written from this plan's
requirements only, per AGENTS.md) → M6 docs/review.

| # | Module | Package / files | Content |
|---|---|---|---|
| M1 | **Connector: shadow registry + dispatch** | `dsh-connector/packages/dsh-connector`: `src/overrides/*` (rewritten: v2 `register` over C-EXT's registry; `table.js`/`chain.js`/`definition.js` removed or reduced), `src/contrib/registry.js` (bare-core-name registrations, per-name stack by sequence, `exposed(name)`, list/notify), `src/contrib/calls.js` (shadow may answer its core tool's K1 codes; folder advice; withdrawal policy of Q4), `src/mcp/tools/dispatch.js` (list substitution and call routing; remove the step-5 chain and `builtIn` port), `src/mcp/tools/handlers.js` + `constants.js` (drop `stages`/`TOOL_STAGES`), `src/wire/index.js`, `src/settings/*` (`disabledOverrides` per Q6), `host-services/overrides.d.ts` + `index.d.ts` (v2 contract), `host-services/sessions.d.ts` + routing (`startOutput`, Q8) | The connector half of mechanism 1. |
| M2 | **Connector settings page** | `dsh-connector/packages/dsh-connector/client.js` `OverridesTab`, `client.settings-kit.js` copy (EN/ZH), `src/settings-page/constants.js` state shape | Rows become "built-in name → exposed plugin tool, others shadowed"; switches per Q6. UI words are the owner's (stage 2 UI/architecture decides the layout). |
| M3 | **Watchdog shadow** | `amenities/watchdog`: `src/supervise-all.js` (override → shadow `ContributedTool` definition), `src/commands.js` (`sessionStart` shared by both tools: purpose optional for the shadow path), `src/tools.js`, `src/constants.js` (TEXT/LOG/SUPERVISE_ALL), `index.js` (inject `dshConnectorToolOverrides` v2, register while toggle on), `README.md` | Mechanism 2. `watchdog_session_start` unchanged. |
| M4 | **Connector tests** (test subagent) | `dsh-connector/packages/dsh-connector/tests/overrides/*` (rewritten), `tests/mcp-tools`, `tests/contrib`, `tests/settings-page`, `tests/wire` expectations (`disabledOverrides`, state `overrides`) | EP/BVA/DT/ST: exposure, last-wins, fallback on dispose/reload/quarantine, pair-only, refusal codes, folder advice, withdrawal mid-call, list_changed. |
| M5 | **Watchdog tests** (test subagent) | `amenities/watchdog/tests/start-override.test.mjs`, `tests/live-config/override-registration.test.mjs` (+ world fakes for v2), `tests/session-start.test.mjs`; release-only `dsh-connector/integration/connector-watchdog` gains a shadow case | toggle on/off ↔ registered/not; brief on start; refusal pass-through; no double brief with watchdog_session_start. |
| M6 | **Design docs + review** | `docs/design/connector-tool-override/README.md` rewritten for shadowing; this plan's decisions recorded; independent code review | |

## 4. Risks / open questions, with recommended answers

**Q1. Keep or remove the v1 dispatch-level override (wrap/replace/stages)?**
Recommend **remove** and replace with shadowing (v2 of the same service name). The owner's "只要做到"
redefines the feature; keeping both doubles the surface and its tests for no consumer (Watchdog is
the only one). Compatibility: v1 shipped only in an alpha; a v1 caller sees `apiVersion: 2` and,
like Watchdog's own `usable()` check, stays idle with a log line. Also remove `TOOL_STAGES` and
the `stages` plumbing in handlers.js/start.js call site (start.js's own `afterManaged` stays: the
plugin start uses it).

**Q2. What exactly is "last registered"?**
Recommend: the newest *visible* registration by a connector-wide sequence number. Re-registration
(plugin reload, Watchdog's settings re-apply) makes it newest. When it leaves or is quarantined,
the next newest visible one — else the built-in — is exposed. Log at info which plugin's tool is
exposed for a name whenever that changes. Shadowable names: **K1 core tools only**; any other bare
name is refused `tool-invalid` (otherwise this becomes an un-namespaced K2 and breaks R-EXT-03).

**Q3. Pair-only scope / `pair`.**
Recommend: `pair` is **not** shadowable (refused `tool-invalid`); it is the authentication
bootstrap and the only tool a pair-only caller sees. Every other shadow keeps its core tool's
visibility (full-power callers only). Needs the owner's OK because the spec says "自带工具" without
exception.

**Q4. Toggle flips / re-applies while a start is in flight.**
Facts: sessions started while the toggle is off are never briefed later; turning it on affects
only later calls (no retroactive brief — the same as 994da392). Turning it off withdraws the
shadow; the built-in is exposed at once. The risk is a call in flight during the withdrawal: today
it is answered `tool-withdrawn` although its session may already exist, and Watchdog re-applies on
*any* setting change (model, intervals), not only the toggle.
Recommend: for **shadow** registrations, a withdrawal stops listing and new calls immediately but
lets in-flight calls finish and answer their real result (drain, still bounded by the timeout).
Also scope the shadow's registration so only the toggle and service availability (not the patrol
limits) re-register it, if `runWithSettings` allows it cheaply (M3 checks; else accept).

**Q5. 30 s contributed-call ceiling vs. a session start.**
A start that runs past 30 s answers `contributor-failed`, counts toward Watchdog's quarantine, and
may still create the session. Recommend: keep the K2 ceiling (DSH's MCP client gives up at 60 s
anyway) but count a shadow's timeout as a failure only after the call settled as failed; and on
quarantine the built-in session_start is exposed again automatically (§2.1), so supervision
degrades, starts do not. Open for the owner: whether a shadow may declare a longer limit than K2's
ceiling.

**Q6. Owner control in Settings → Tool overrides.**
Spec has no switches. Recommend: the tab lists each shadowed built-in name with the exposed plugin
tool and the shadowed ones (read-only); remove the per-row switches and the `disabledOverrides`
setting (a saved value parses and is inert, the same treatment as `defaultScope`). Owner control
of Watchdog's shadow is the "Supervise new sessions" toggle; of any other plugin, disabling that
plugin. If the owner wants switches kept, reuse `disabledOverrides` with the same id format
`<namespace>:<tool>` so saved choices carry over (a disabled shadow is simply not visible).

**Q7. Empty derived purpose.** `watchdog_session_start` refuses `empty-purpose`; the shadow must
not refuse a start the built-in would accept. Recommend: start anyway; a brief with an empty purpose
is skipped and logged (`supervised: false`), exactly like a refused brief today.

**Q8. Advertised schemas and description.**
Recommend: input = `startInput` verbatim; output = K1 session_start's success fields (exposed as a
new frozen `dshConnectorSessions.startOutput`, `ok` removed, plus `supervised: boolean`); the
answer carries every K1 success field unchanged. The description is model-facing text: proposal =
K1 session_start's description + one sentence that Watchdog supervises the started session with its
title and message as purpose — **wording for the owner to approve** (no model-written UI text).

**Q9. Backward compatibility with 994da392.**
Unchanged for users: toggle name/field `superviseAllStarts`, default on, auto-brief semantics,
`watchdog_brief`/`watchdog_refine` texts, `watchdog_session_start`, the settings card help text.
Changed: session_start's description/output gain supervision; refusal mapping as Q1–Q5; the Tool
overrides tab (Q6); v1 override service removed (Q1). One subtle difference: the plugin start
records the principal's *current* credential generation for `checkTurn`, the native start the
request's (routing `manageWorkNow` vs `manageWork`) — identical unless the credential rotates during
the call; accepted.

**Q10. Security note.** The namespace is not a security boundary (S5-Q5 A); any installed plugin
can already run arbitrary code in-process, but shadowing makes interception of e.g.
`approval_answer` a one-liner. Recommend making it visible (Q2 log + Q6 list) rather than adding
an allow-list, unless the owner wants core tools beyond `session_start` excluded.
