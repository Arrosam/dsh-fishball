# Connector override as name shadowing — Stage 1: architecture

> **Removed (the owner, 2026-12-22):** the feature this document designs is gone from the connector, and so is its
> only consumer, `dsh-connector-watchdog` ([release note](<../../releases/unreleased.md>)). Kept as history.

Status: **architecture only** (stage 1 deliverable of the feature-dev flow). Nothing here is implemented.
Base: branch `design/override-name-shadowing` at `1ec0ea07` (PLAN.md), on `staging` `994da392`.
Input: [PLAN.md](PLAN.md) §0 (the owner's spec), §2 (feasibility), §3 (module split), §4 (open questions).
Paths below are relative to `dsh-connector/packages/dsh-connector/` (connector) or `amenities/watchdog/`
(Watchdog) unless they start with `docs/`.

The owner's spec in one line: a plugin tool registered under a built-in tool's name hides every other
tool of that name, the built-in included, and only the **last-registered** one is exposed; Watchdog's
"Supervise new sessions" becomes such a tool: the original `session_start` in full **plus** Watchdog.

---

## 1. Shape of the change

```
                     ┌──────────────── dsh-connector (connector row) ────────────────┐
 plugin ──register──▶│ dshConnectorToolOverrides v2  (src/overrides, thin)           │
 (Watchdog)          │        │                                                      │
                     │        ▼                                                      │
                     │ C-EXT registry (src/contrib/registry.js)                      │
                     │   table   : publicName → reg            (K2 tools, as today)  │
                     │   shadows : coreName  → [reg…] by seq   (NEW)                 │
                     │   name rule (K1 core names, not pair), exposed, resolveShadow │
                     │        │                                                      │
                     │ C-EXT calls (src/contrib/calls.js)                            │
                     │   call(publicName)        (K2, unchanged)                     │
                     │   callShadow(coreName, …) (NEW: K1 codes, drain, late count)  │
                     │        ▲                                                      │
 MCP client ─tools/*─▶ dispatch.js (C-TOOLS)                                         │
                     │   tools/list : core slot ← exposed shadow entry, else K1      │
                     │   tools/call : core name → callShadow, undefined → callCore   │
                     └───────────────────────────────────────────────────────────────┘
```

What goes away: the v1 chain (wrap / replace / stages) at dispatch step 5, the `builtIn` port, the
`stages` plumbing into `handlers.js`, `TOOL_STAGES`, the `disabledOverrides` setting (§6).
What stays: K1's tool table and schemas, K2 `dshConnectorTools` (frozen, R-EXT-11), start.js's
`startManaged` with its own `afterManaged` parameter, `dshConnectorSessions.start`.

---

## 2. Shadow registry

### 2.1 Where it lives and why

Shadows are kept **inside C-EXT's registry** (`src/contrib/registry.js`), not in a separate table under
`src/overrides`. Everything a shadow needs is already the registry's, and it must be *one* record per
contributor, not two that can disagree:

| Need | Reused from registry.js |
|---|---|
| Caller identity | `admit(ctx)` (Cordis tracker → `contributorOf`, reserved namespaces, namespace claims TQ-13, inactive caller) |
| Definition validation | `defineTool` (K2), `effectiveLimits`, `toolEntry` (MCP `Tool` with the `_meta` contributor tag, `advertisedOutputSchema`) |
| Lifetime | the effect bound to the **calling** fiber (`who.ctx.effect`), the idempotent disposer, `activationEnded` |
| Visibility | `isVisible(reg)`: not disposed, owner fiber live, activation current and not quarantined, registry open |
| Quarantine | `count(act, failed)` / `recordOutcome` / `activationQuarantined` (more than 4 failures in the last 10) |
| In-flight tracking | `track`, `runningFor` (`TOOL_LIMITS.contributorInFlightCalls`) |
| List change notice | `changed()`, coalesced per event-loop turn → `onToolsChanged` → `notifications/tools/list_changed` |

Consequence (intended): a package's shadows and its K2 tools share **one activation**: one quarantine
counter, one namespace claim. A shadow that fails 5 of 10 calls quarantines the package's K2 tools too,
and the other way round. This is K2's rule ("the quarantine is on the activation") unchanged.

### 2.2 Data model

```js
ShadowReg = {
  kind: 'shadow',              // tells it from a K2 table reg in shared code paths
  publicName: coreName,        // published verbatim, e.g. 'session_start'
  def, limits, entry,          // as a K2 reg; entry = toolEntry(coreName, def, who)
  act, owner,                  // activation record and owner fiber, as a K2 reg
  seq,                         // registry-wide monotonic counter, taken at registration
  disposed,                    // boolean
}
shadows: Map<coreName, ShadowReg[]>            // each array ordered by seq ascending (append only)
lastExposed: Map<coreName, ShadowReg | null>   // what clients were last told; change detection only
```

- `seq` belongs to the registry (one registry per connector activation). A re-registration (plugin
  reload, Watchdog's settings re-apply) is a new reg with a new, higher `seq`, so it becomes the newest.
- One live reg per **(package namespace, coreName)**: a second `register` while the first is live is
  `tool-exists` (K2's same-package duplicate rule). A holder whose owner fiber is gone or whose
  activation ended is removed first, as `register` treats a K2 holder today.
- Different packages may stack any number of shadows on one core name.

### 2.3 States of one shadow registration

| State | Condition | In the stack | Listed / callable |
|---|---|---|---|
| **exposed** | visible, and the highest `seq` among the visible regs of its name | yes | yes, in the core tool's slot |
| **shadowed** | visible, but a visible reg with a higher `seq` exists | yes | no |
| **quarantined** | `act.quarantined` | yes (until its activation ends) | no |
| **pending withdrawal** | owner fiber UNLOADING or activation not current; disposer not yet run | yes | no (visibility is evaluated per request, so the fallback is immediate) |
| **disposed** (dead) | disposer ran, fiber effect ran, activation ended, or registry closed | removed | no |

Transitions: `register` → exposed (it is the newest), and the previous exposed one becomes shadowed;
quarantine → quarantined; dispose / unload / activation end → removed. When the exposed one leaves, the
next-newest visible reg is exposed again; with none left, the built-in is. "Exposed" is never stored but
computed (`exposedReg(name)` = the last visible reg of `shadows.get(name)`), so it cannot go stale.

### 2.4 Registry additions (internal; on no service)

```js
registerShadow(ctx, definition) → Dispose      // throws ToolContributionError {code}
exposed(coreName) → McpTool | undefined         // the exposed shadow's entry, for tools/list
resolveShadow(coreName) → ShadowReg | undefined // the exposed shadow, for tools/call
shadowRows() → readonly Row[]                   // the owner's view (§2.7)
```

`registerShadow` = `admit` → `defineTool` → name rule (§2.5) → holder check → `claim` → fiber
effect → push with `seq` → `reexpose(name)`. It is K2 `register`'s body with the table insert
swapped for the stack push: M1 extracts the shared steps into one function, it does not copy them.

`reexpose(name)` compares `exposedReg(name)` with `lastExposed`. On a difference it updates
`lastExposed`, logs `LOG.exposed` at info (`tool %s served by %s`: the namespace, or `built-in`;
never arguments) and calls `changed()`. It runs after every mutation that can move exposure:
`registerShadow`, `removeWhere`, `activationEnded`, `activationQuarantined`. `close()` clears the
stacks with the table.

`list()` and `resolve()` stay table-only: a shadow is never listed among the contributed tools and is
never reachable under a `<namespace>.<name>` public name.

### 2.5 Name rule

Shadowable names = K1 `TOOLS` names minus `PAIR_ONLY.tools` (that is, minus `pair`; §8 Q3). Any other
bare name → `tool-invalid` (so this never becomes an un-namespaced K2, R-EXT-03). Computed once from K1
(`mcp-schema` is a frozen K1 interface that registry.js already imports) and held as `SHADOW.names` in
`src/contrib/constants.js`: the registry owns the mechanism and the rule that guards it; there is no
second copy in `src/overrides`.

### 2.6 `dshConnectorToolOverrides` v2

`host-services/overrides.d.ts`, rewritten:

```ts
import type { Dispose } from './index.js'
import type { ContributedTool } from '../tools/index.js'

export type ShadowRefusalCode =
  'tool-invalid' | 'tool-exists' | 'contributor-unidentified' | 'namespace-reserved' | 'registry-closed'

export interface DshConnectorToolOverrides {
  readonly apiVersion: 2
  /**
   * Registers definition under its bare name, which must be a built-in (K1 core) tool's name other
   * than pair. Of all tools registered under one name only the newest live one is exposed (tools/list
   * in the built-in's slot, tools/call by that name); the others, the built-in included, are not.
   * When it leaves (dispose, unload, reload, quarantine) the next newest, else the built-in, is
   * exposed again. Ends with the disposer, the fiber that registered it, or the connector.
   * Its calls run C-EXT's pipeline (K2 limits and quarantine) with the differences of ARCH §3.3.
   * @throws an error whose code is a ShadowRefusalCode
   */
  register(definition: ContributedTool): Dispose
}
```

`src/overrides/index.js` (rewritten, composition only): `createToolOverrides({contributions})` →
`{service, provide, list}`, where `service = {[HOST.tracker]: HOST.trackerOptions, apiVersion: 2,
register(definition) { return contributions.shadows.register(callerOf(this), definition) }}`;
`provide(ctx)` provides it on the connector row's context (once per activation, `SERVICE_REUSED` as
today); `list` = `contributions.shadows.rows`. It has no `close`: the registry closes with
`contributions.provide`'s effect. `createContributions` gains a non-service member
`shadows: {register, exposed, resolve, rows}`; the K2 `service` object keeps exactly its K2 members.
Refusals reuse K2's `REGISTER_REFUSAL` codes; v1's `OVERRIDE_REFUSAL`, `OVERRIDE_MODE`,
`OVERRIDE_STATE`, `FAILURE_POLICY`, `HOOK`, `HOOK_FAILURE` and `OVERRIDE_ID` go.

`host-services/index.d.ts`: export list updated; its header ("Each has `apiVersion: 1`") names this
service as the exception. Feature detection: a consumer uses the service only when `apiVersion === 2`;
any other value means "absent" (UIM-EP-01 #5).

### 2.7 Owner view (settings state `overrides`)

The shape is [UI.md](UI.md) §2.3 (the stage 1 UI design, `3ca1c118`), which this architecture adopts:
one group per core name that has at least one stacked registration, in K1 `tools/list` order, each
`{tool, rows}` with the plugin registrations newest first (by `seq`) and a `{builtIn: true, state}`
row last; a plugin row is `{plugin, version, state}`, `state` ∈ `active | shadowed | quarantined`.
Exactly one row per group is `active`: the exposed shadow (§2.3 "exposed"), or the built-in when no
shadow is visible. Pending-withdrawal regs are left out. `shadowRows()` builds it in the registry (the
only place that knows `seq`, visibility and quarantine); `src/overrides` passes it through as `list`;
`wire/index.js` `settingsState` keeps the key `overrides`; `settings-page/constants.js` documents it.

---

## 3. Dispatch

### 3.1 `tools/list`

```js
tools: fullPower(caller)
  ? [...TOOLS.map((tool) => contributions?.shadows.exposed(tool.name) ?? tool), ...(contributions?.list() ?? [])]
  : PAIR_ONLY_TOOLS
```

The exposed shadow's entry takes the built-in's slot, so the order of the list does not change; its
`_meta` names the plugin. Pair-only callers are untouched (`pair` is not shadowable).

### 3.2 `tools/call`

```
core name, full-power caller:
  result = await callShadow(name, args, caller, signal)   // C-EXT; undefined = no exposed shadow
  return result ?? callCore(core, args, caller, signal)    // steps 3–4 and 6; no step-5 chain any more
core name pair, pair-only caller: callCore (unchanged)
contributed name, full-power caller: callContributed (unchanged)
anything else: JSON-RPC -32602 (unchanged)
```

- One resolution per call (`resolveShadow` inside `callShadow`), so there is no window between "is it
  shadowed" and "call it". Routing is by name at call time: a client holding an old list reaches
  whatever is exposed now.
- `callShadow` is given the core tool's argument options for its input refusal,
  `{advice: folderAdvice(name), emptyArrays: EMPTY_ARRAYS}`, so a shadow of `session_start` refuses a
  bad `folder` with the built-in's folder advice and `[]` hint (PLAN §2.1 item 2).
- A throw out of `callShadow` (C-EXT is built never to throw) → `operation-failed`, logged, as
  `callContributed` does.
- K1's step 6 (the answer against K1's output schema) does **not** run on a shadow's answer. The shadow
  advertises its own output schema and C-EXT checks the answer against that. The connector does not
  enforce that a shadow stays drop-in compatible (the spec only says which tool is exposed); Watchdog
  keeps itself compatible on purpose (§4.2).

Automatic fallback needs no code in dispatch: once the exposed shadow is disposed, its plugin unloads or
reloads, or its activation is quarantined, `resolveShadow` returns the next visible reg or
`undefined` (→ built-in) at the next request, and `reexpose` sends `list_changed`.

### 3.3 The C-EXT pipeline for a shadow (`calls.js`)

`call(publicName, …)` and `callShadow(coreName, …)` share one `invoke(reg, args, context, options)`.
They differ only where a shadow stands in for a K1 tool:

| Point | K2 tool (unchanged) | Shadow | Why |
|---|---|---|---|
| Argument bytes | ≤ `limits.argumentBytes` (64 KiB ceiling) | **not checked**; the endpoint body limit, the element limit (`exceedsToolInputLimit`) and the core tool's payload rules apply | `maxMessageBytes` defaults to 64 KiB: a near-limit first message plus title and folder would be refused `limit-exceeded` by the shadow while the built-in accepts it. A stand-in must not refuse what the built-in accepts. |
| Input refusal | `argumentsRefusal(inputSchema)` | the same, plus the core tool's `advice` / `emptyArrays` (§3.2) | folder advice parity |
| Refusal codes answered as they are | `def.codes` ∪ K2 `SHARED_CODES` | `def.codes` ∪ `SHARED_CODES` ∪ **K1 `REFUSAL`** | `invalid-arguments`, `too-large`, `feature-off`, … from `sessions.start` must reach the caller as the built-in answers them. `contributor-failed` and `tool-withdrawn` are not in K1 `REFUSAL`, so they stay the connector's own. |
| Refusal message | redacted, cut to `TOOL_LIMITS.messageChars` (500) | the same | the redaction is a security rule for plugin text; a field list over 500 code points is cut (accepted) |
| Withdrawal while running | aborted → `tool-withdrawn` | **drained**: not aborted; the call answers its real result (still bounded by the timeout). `registry.close()` (connector unload) still aborts | a start answered `tool-withdrawn` may already have created its session (PLAN §2.1 item 4, Q4) |
| Timeout (30 s) | `contributor-failed`, counted at once | `contributor-failed` answered and **counted as a failure at once**, no grace; the late outcome (success or not) is only logged once per activation (`LOG.lateResult`), never counted, and resets nothing. The timed-out call does **not** fall back to the built-in | owner ruling on audit M1 (2026-12): a hung or always-late stand-in must reach the quarantine that brings the built-in back; its `execute` may still be running, so a built-in rerun could duplicate the start |
| In-flight bound | 16 per contributor; a timed-out call frees its slot at the timeout | 16, shared with the package's K2 calls; a call **keeps its slot until `execute` settles**, also after its timeout or a client cancel. When every slot is held by calls past their timeout, `queue-full` is answered and **counted as a failure** (`stalled`) | hung calls stay bounded, and calls that never settle still reach the quarantine. Quarantine withdraws the shadow at once: later calls run the built-in, which never waits on the plugin's slots |

What that means for a `session_start` stand-in:

| Case | Built-in answers | Shadow (Watchdog) answers |
|---|---|---|
| schema violation | `invalid-arguments` + field list (+ folder advice) | the same (C-EXT precheck with the core options) |
| payload rule (length, count, preset, folder) | K1 code + message | the same code (from `sessions.start`, passed through); message cut at 500 |
| arguments over 64 KiB, within the endpoint and payload limits | accepted | accepted (argument-bytes check skipped) |
| domain refusal (`feature-off`, `too-large`, …) | K1 code | the same K1 code |
| unexpected failure in the start | `operation-failed` | `operation-failed` (`sessions.start` maps it) |
| start runs over 30 s | answered when done (DSH's MCP client gives up at 60 s) | `contributor-failed` at 30 s, counted; the session may still be created |
| plugin throws / bad shape | — | `contributor-failed`, counted (K2) |
| shadow withdrawn mid-call | — | the real result (drain) |
| 17th concurrent call of the package | accepted | `queue-full` (counted when all 16 are past their timeout) |

**Is that acceptable for the stand-in?** Yes, with the shadow-only rules above (no argument-bytes cap,
slots held until `execute` settles). What remains different is the 30 s answer cap and the in-flight bound. A start
is create → title → model → manage → brief (one store write) → first message queued; it does not wait for
the turn (`running` is a flag), so 30 s is far above its normal run time, and DSH's own MCP client gives
up at 60 s anyway. A timed-out start that still creates its session invites a duplicate start, the risk a
client-side timeout already carries for the built-in. If stalls repeat, quarantine brings the built-in
back, so starts degrade to unsupervised, never to failing. A longer per-shadow limit than K2's ceiling
stays an owner question (§8 Q5).

---

## 4. Watchdog's `session_start` stand-in

### 4.1 Registration

In `index.js`, v1's sub-scope `ctx.inject([dshConnectorToolOverrides], …)` becomes
`ctx.inject([dshConnectorSessions, dshConnectorToolOverrides], (scope) => …)`, still inside
`runWithSettings`'s child, and still only when `superviseAllStarts !== false` and a model is set
(Watchdog enabled). It registers only when all of these hold:

- `overrides.apiVersion === 2` (else `LOG.overridesMissing` and idle, as today);
- `sessions.apiVersion === 1`, `typeof sessions.start === 'function'`, and `sessions.startOutput` and
  `sessions.startDescription` present (else the same log line, idle).

It registers through `scope[overrides].register(definition)` inside `scope.effect`, so the connector
traces Watchdog's package as the owner and the registration ends with the sub-scope. A refusal is logged
by code (`LOG.overrideRefused`) and nothing is registered. The shadow starts through the `sessions` handle
of its **own** sub-scope. (Development, review M-2: the brief and the permission delegate still live in
the K2 tools sub-scope, so the shadow's sub-scope also injects `dshConnectorTools` and registers only
while it is usable: a session_start that says Watchdog supervises is never exposed while it cannot.)

`WATCHDOG.service.apiVersion` (one value for every service today) splits into per-service versions:
`sessions: 1, tools: 1, overrides: 2`.

### 4.2 Definition (`src/supervise-all.js` `startShadow({sessions, commands})`)

| Field | Value |
|---|---|
| `name` | `SUPERVISE_ALL.tool` (`session_start`) |
| `description` | `sessions.startDescription` + `TEXT.superviseAllSuffix`: **wording for the owner** (§8 Q8) |
| `inputSchema` | `sessions.startInput` verbatim (no `purpose` / `scope`) |
| `outputSchema` | `sessions.startOutput` with `supervised: boolean` added to `properties` and `required` |
| `codes` | none (K1 codes pass as a shadow's; Watchdog's own codes never reach this path) |
| `annotations` | as `watchdog_session_start`'s row (not read-only, not destructive, not idempotent, closed world) |
| `limits` | none declared (the ceilings) |
| `execute(args, {principal})` | `commands.supervisedStart(sessions, args, principal.key)` |

### 4.3 Behaviour (`src/commands.js`)

`sessionStart` (`watchdog_session_start`) and the shadow share one private step
`#startBriefed(sessions, startArgs, principalKey, brief)`:

```
afterManaged(sessionId, managed):
  if managed: supervised = (await this.call(TOOL.brief, {sessionId, ...brief}, principalKey)).ok === true
started = await sessions.start({principalKey, args: startArgs, afterManaged})
```

- **watchdog_session_start** (contract unchanged): `requirePurpose(purpose)` first; `brief = {purpose,
  scope}`; a refusal answers `TEXT.startRefused(code, message)` under K2's code mapping (it is a K2 tool;
  integration case WD-L13 unchanged).
- **shadow**: `brief = {purpose: derivedPurpose(args), scope: SUPERVISE_ALL.scope}` (title + message, cut
  to 500 code points; no scope). **No** `empty-purpose` refusal before the start (PLAN Q7): an empty
  derived purpose makes the brief refuse `empty-purpose`, which is logged (`LOG.startBriefRefused`) and
  answers `supervised: false`. A start refusal passes through **verbatim** (`{ok: false, code,
  message}`): the K1 code survives (§3.3), so there is no `TEXT.startRefused` wrapping. A success
  answers every K1 success field unchanged, plus `supervised`.
- A brief failure never stops the start (start.js already logs an `afterManaged` throw and goes on).

The brief goes through `BriefCommands.call(TOOL.brief, …)`, the entry `watchdog_brief` uses, so it is
exactly `watchdog_brief`'s brief for the starting principal.

### 4.4 No recursion, no double brief, what is not covered

- The shadow's body calls `dshConnectorSessions.start`, the shared `startManaged`, which is **not** a
  tool call: it never reaches dispatch, so never the shadow again. v1's loop guard is not needed.
- Fishball core and `watchdog_session_start` call `sessions.start` directly and never pass through the
  shadow, so a session they start is briefed once, with the caller's explicit purpose and scope. The
  persona line "use watchdog_session_start instead of session_start" stays right. No Fishball change.
- DSH's own **New session** button does not go through the connector: not supervised, as before; the
  settings help text already says so.
- Toggle off → nothing registered → the built-in is exposed (`list_changed`). Toggle on → registered →
  exposed. No retroactive brief either way.

### 4.5 Connector additions for the stand-in (`dshConnectorSessions`, additive; `apiVersion` stays 1)

- `startOutput`: K1 `session_start`'s success branch (the `oneOf` branch with `ok: const true`) with
  `ok` removed from `properties` and `required`; computed once in `wire/domain.js` from K1 `TOOLS`,
  frozen. (`advertisedOutputSchema` refuses a data schema that declares `ok`.)
- `startDescription`: K1 `session_start`'s `description`, frozen, so the shadow extends the built-in's
  text without a second copy that could drift; K2's 2 KiB description bound leaves room for one sentence.

Additive members of a v1 service: an older consumer ignores them; a newer one feature-detects them.

---

## 5. Module contracts (M1–M6)

Order: **M1 → (M2 ∥ M3) → M4 / M5 → M6**. M1's first commit freezes the contracts (`host-services/*.d.ts`
and the settings state row of §2.7), so M2 and M3 start from types, not from M1's internals.

| # | Owns | Provides | Consumes |
|---|---|---|---|
| **M1** Connector core | `src/contrib/{registry,calls,index,constants}.js` (shadow stacks, `seq`, `exposed`, `resolveShadow`, `shadowRows`, `callShadow`, §3.3's rules, `LOG.exposed` / `lateResult`); `src/overrides/{index,constants}.js` v2 (delete `table.js`, `chain.js`, `definition.js`); `src/mcp/tools/dispatch.js` (§3.1–3.2; remove step 5, `builtIn`, the `overrides` dep, `LOG.overridesFailed`); `handlers.js` (drop `stages`); `mcp/tools/constants.js` (drop `STAGE`, `TOOL_STAGES`); `src/wire/{index,domain}.js` (`createToolOverrides({contributions})`, `startOutput`, `startDescription`); `src/settings/*` (drop `disabledOverrides`); `host-services/{overrides,sessions,index}.d.ts` and `README.md` | M2: the state rows (§2.7). M3: `dshConnectorToolOverrides` v2, `startOutput`, `startDescription`. M4: the behaviour of §2–3 | K1 (`mcp-schema`), K2 (`tools`), existing C-EXT |
| **M2** Settings page | per [UI.md](UI.md): `client.js` `OverridesTab` (read-only rows: name → exposed tool, then the shadowed ones; no switches), `client.settings-kit.js` copy EN/ZH, `settings-page/constants.js` doc | the owner's view | M1's state rows; **UI words from the owner** |
| **M3** Watchdog | `index.js` (§4.1), `src/supervise-all.js` (`startShadow`; `derivedPurpose` kept), `src/commands.js` (§4.3), `src/constants.js` (per-service versions, `SUPERVISE_ALL` without `stage`, the TEXT suffix, LOG lines), `src/tools.js` (rows unchanged), `README.md` | M5: the behaviour of §4 | M1's d.ts contracts only |
| **M4** Connector tests (test subagent, from this doc and PLAN only) | `tests/overrides/*` (rewritten), `tests/mcp-tools`, `tests/contrib`, `tests/settings-page` (`overrides-about-cases`), `tests/wire/cases.mjs`, `tests/interactions/restart-cases.mjs`, `tests/support/settings-constants.mjs`, `dsh-connector-test-helpers/src/connector-world/constants.mjs` | evidence | M1, M2 |
| **M5** Watchdog tests (test subagent) | `tests/start-override.test.mjs` → shadow cases, `tests/live-config/{override-registration.test.mjs,world.mjs,constants.mjs}` (v2 fakes), `tests/session-start.test.mjs`; release-only `dsh-connector/integration/connector-watchdog` gains a shadow case | evidence | M3 (+ M1 for integration) |
| **M6** Docs + review | `docs/design/connector-tool-override/README.md` rewritten for shadowing; `dsh-connector/docs/watchdog-project-notes.md` and host-services README lines; §8's decisions recorded; an independent review of the whole diff | — | all |

Inputs for the M4 / M5 test subagents (techniques per AGENTS.md):
- **State transitions** (§2.3): register; a second package registers; dispose the newest; reload;
  quarantine; connector unload; the exposed tool and `list_changed` after each.
- **Decision table** (§3.2): {core, contributed, unknown name} × {full-power, pair-only} × {shadow exposed,
  none}.
- **Equivalence / boundary**: the name rule (each K1 name, `pair`, a non-K1 bare name, a namespaced
  name); argument size at 64 KiB ± 1 for a shadow vs a K2 tool; refusal code classes (declared, shared,
  K1, connector-only); the 30 s timeout with a late success / a late failure; the 16th / 17th in-flight call.
- Watchdog: toggle on/off ↔ registered/not; no model; an older connector (`apiVersion` 1) → idle; brief
  on start; empty derived purpose → started, `supervised: false`; refusal pass-through with its K1 code;
  `watchdog_session_start` briefs once and does not go through the shadow.

---

## 6. Migration

### 6.1 The merged 994da392 dispatch-hook code (removed, PLAN Q1)

| Piece | Fate |
|---|---|
| `src/overrides/table.js`, `chain.js`, `definition.js` | deleted |
| `src/overrides/index.js`, `constants.js` | rewritten as v2 (§2.6) |
| dispatch step 5, the `builtIn` port, the `overrides` dep, `LOG.overridesFailed` | deleted; `callCore` keeps steps 3–4 and 6 |
| `handlers.js` `stages`, `STAGE`, `TOOL_STAGES` | deleted; `startManaged`'s `afterManaged` stays (the plugin start uses it) |
| `host-services/overrides.d.ts` v1 types (`ToolOverride`, `WrapOverride`, …) | replaced by v2 (§2.6) |
| Watchdog `startOverride` (an `afterManaged`-only override) | replaced by `startShadow` (§4.2) |
| `tests/overrides/*` | rewritten by M4 |

Across versions (feature detection, no shim):

| Connector \ Watchdog | v1.2.0-alpha.1 / staging (v1 consumer) | this change (v2 consumer) |
|---|---|---|
| v1.2.0-alpha.1 / staging (v1 provider) | as today | sees `apiVersion: 1` → logs `overridesMissing`, no shadow; built-in exposed |
| this change (v2 provider) | sees `apiVersion: 2` → logs `overridesMissing`, idle; built-in exposed | shadow |

There is no v1 consumer besides Watchdog (`git grep dshConnectorToolOverrides`).

### 6.2 Saved settings

- Connector `disabledOverrides`: removed from the schema and from `settings.read()`. A saved value stays
  in the profile as an unknown key, is not served by DSH's settings service and is read by nothing: inert,
  the treatment `defaultScope` got. **For the release notes:** an owner who switched off
  `dsh-connector-watchdog:session_start` in the alpha now controls it only with Watchdog's "Supervise new
  sessions" toggle; the old switch no longer holds (owner OK needed, §8 Q6).
- Watchdog `superviseAllStarts`: unchanged (name, default on, meaning).
- No data migration and no stored shadow state: the stacks are rebuilt by registration at every load.

---

## 7. Logging

Connector (`dsh-connector-contrib` logger; namespaces, tool names and codes only, never arguments,
results, principals or tokens, R-SEC-02):
- `LOG.registeredShadow` (`contributor %s registered a shadow of built-in tool %s`) for a shadow; `LOG.refused` reused (with the bare name);
- `LOG.exposed` (new, info): `tool %s served by %s` on every change of a name's exposed tool;
- `LOG.lateResult` (new, warn, once per activation): a shadow's call answered (and counted) at the
  timeout settled later (with its outcome kind).

Watchdog: `LOG.overridesMissing`, `LOG.overrideRefused`, `LOG.startBriefRefused`, `LOG.startBriefFailed`
kept (wording adjusted where it names the mechanism).

---

## 8. Open questions: resolutions

| # | Question | Resolution | Status |
|---|---|---|---|
| Q1 | Keep v1 wrap / replace / stages? | **Remove**; `dshConnectorToolOverrides` becomes v2 `register(definition)` (§2.6, §6.1). | Resolved (PLAN Q1, this task's brief) |
| Q2 | What is "last registered"? | The newest **visible** registration by registry-wide `seq`; a re-registration becomes the newest; leaving or quarantine exposes the next newest, else the built-in. Shadowable: K1 core names only (`tool-invalid` otherwise). Across DSH restarts and connector reloads, the plugins' load order decides. Exposure changes are logged (`LOG.exposed`) and shown (§2.7). | Resolved |
| Q3 | Pair-only scope / `pair` | `pair` is **not shadowable**; every other shadow is full-power only (pair-only callers still see `pair` alone). One constant (`SHADOW.names`), so the owner's answer is a one-line change. | Recommended; **owner OK needed** (the spec says "自带工具" without exception) |
| Q4 | Toggle flips / re-applies mid-call | Shadow withdrawals **drain** in-flight calls (§3.3). The shadow stays inside `runWithSettings`'s child: the Watchdog core it calls restarts with that child on any setting change, so registering it outside would only move the gap. During a re-apply (child teardown → store reopen → register, milliseconds) calls fall back to the built-in and start unsupervised, and two `list_changed` notices go out. Accepted. | Resolved |
| Q5 | The 30 s ceiling | Keep K2's ceiling; no argument-bytes cap for shadows (§3.3). A shadow's timeout is counted at once and its call holds its slot until `execute` settles (owner ruling on audit M1, replacing the earlier deferred count). | Resolved; **owner**: may a shadow declare a longer limit than K2's? (deferred; default no) |
| Q6 | Owner control | A read-only "Tool overrides" list (§2.7), no switches; `disabledOverrides` removed and inert (§6.2). Control: Watchdog's toggle, or disabling the plugin. | Recommended; **owner OK needed** (plus M2's UI words) |
| Q7 | Empty derived purpose | Start anyway; the brief refuses `empty-purpose`, logged, `supervised: false` (§4.3). | Resolved |
| Q8 | Schemas, description | Input `startInput`; output `startOutput` + `supervised`; description `startDescription` + one sentence (§4.2, §4.5). | Resolved; **the owner writes the sentence** |
| Q9 | Back-compat with 994da392 | As PLAN Q9, plus §3.3's differences (30 s answer cap, the shared in-flight bound, messages cut at 500) and §6.2's switch note. The `manageWorkNow` vs `manageWork` difference is accepted. | Resolved |
| UI-Q5 | Does Watchdog register its shadow while the judge model is unset? | **No.** Without a model Watchdog is disabled (`applyWith` returns before any sub-scope), so there is no brief to add; the built-in stays exposed and the tab shows no group (UI.md state 4) on a fresh install until a model is set. | Resolved (unchanged from today's override) |
| Q10 | Security | No allow-list; made visible through `LOG.exposed` and the owner's list. | Recommended; the owner may narrow `SHADOW.names` |

Owner decisions needed before or during M2 / M3 (none blocks M1): Q3, Q5 (a longer limit), Q6, the Q8
sentence, M2's UI words.

---

## 9. Development record (branch `feat/override-name-shadowing`)

The owner approved this design ("批准，进入开发", 2026-12-10). Implemented with every recommendation
above: `pair` not shadowable (Q3), K2's 30 s ceiling kept (Q5), read-only owner list and
`disabledOverrides` removed (Q6), UI.md's proposed words (UI-Q2) and tip text. The owner confirmed all
of these after development (2026-12-10), including the Q8 sentence (Watchdog `TEXT.superviseAllSuffix`)
and UI.md's words as implemented.

Differences from the text above, decided in development:
- `createContributions`' non-service member is `shadows: {register, exposed, call, rows}`: dispatch
  calls `shadows.call` (C-EXT resolves once inside), so no `resolve` is exposed (§2.6, §3.2).
- `dshConnectorSessions.start` refuses a bad folder with session_start's folder advice (schema refusal
  and placement `FolderRefusal`), shared with dispatch (`start.js`), so a stand-in keeps the built-in's
  words (review M-1; §3.3 "payload rule" row).
- Watchdog's shadow also needs `dshConnectorTools` (§4.1 note). The brief's refusal or failure is
  logged by `BriefCommands` for both `watchdog_session_start` and the shadow.
- The connector's `client.settings-kit.js` is generated: the copy changes live in
  `dsh-fishball/packages/core/client.settings-kit.js` (`node scripts/client-stamps.mjs`).
- Accepted (review L-5): a same-package re-registration whose old holder is already dead logs
  `served by built-in` then the new holder; clients get one coalesced `list_changed`.
