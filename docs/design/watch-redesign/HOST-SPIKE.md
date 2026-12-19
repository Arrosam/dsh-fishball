# Watch redesign — DSH 0.3.0-rc.2 host-capability spike

**Branch:** `split/WATCH-SPIKE` (base `split/WATCH-DESIGN`, `b185c50c3`).
**Scope:** proof/notes only; no product implementation. No main DSH, main Fishball, real profile or credentials were touched; no network or external side effects.
**Host inspected:** installed DSH `0.3.0-rc.2` packages under `~/Library/Application Support/DSH/data/versions/0.3.0-rc.2/node_modules`.
**Profile inspected (read-only, secrets redacted):** Fishball child profile `~/.dsh/fishball/runtime/dsh-home/profiles/fishball/`.
**Proof harness:** [`spike/prove.mjs`](spike/prove.mjs), fixtures [`spike/fake-llm.mjs`](spike/fake-llm.mjs) and [`spike/watch-preset.mjs`](spike/watch-preset.mjs); raw recorded result [`spike/evidence.json`](spike/evidence.json).

Run from this worktree (Node 22.14+; use `WATCH_SPIKE_RUNTIME` to point at another installed `node_modules`):

```sh
node docs/design/watch-redesign/spike/prove.mjs < /dev/zero
```

The script creates a throwaway `DSH_HOME` under the OS temp directory, boots the shipped `web` profile in-process with a scripted model, runs real `ScheduleService` delivery with `target: { kind: "new" }`, and deletes the temp home. `< /dev/zero` keeps DSH's stdin-EOF shutdown from firing during setup; the script exits itself after writing evidence.

## Verdict at a glance

| # | Question | Result |
|---|---|---|
| 1 | `ctx.schedule.create` with `rrule` + `new` target `{cwd, agentPreset}` | **Yes.** Exact API and record verified in source and live host. The created session id is only exposed through the delivery receipt/history (`lastDelivery.targetSessionId` / history `targetSessionId`), not in the create result or before receipt. |
| 2 | Delivered schedule metadata and tool binding | **Yes, with a correction:** `schedule_id_json` and `occurrence_at` are not structured message fields; they are host-rendered text lines in a `user/message` whose `source` is `{kind:"schedule"}`. A tool in the session can read them reliably from `exec.agent.session.snapshotEvents()` and must filter by `source.kind === "schedule"`. |
| 3 | Dedicated `fishball-watch` preset and exact tool root | **Yes.** A bundle row using `@deepseek-ai/dsh-agent-preset`, plus a preset-scoped custom `NativeToolRegistry` allowlist, hides every unlisted native/MCP tool (including write/send/schedule/taskboard/message/subagent tools). MCP needs an explicit exact-name manifest; DSH exposes no read-only classification. Root is per preset revision, not per Watch. |
| 4 | Preset-scoped `watch_finish` invoked by a fresh scheduled session | **Yes.** Registered in the preset plugin scope; proof shows the scheduled fresh session sees it, calls it, it gets `exec.agent`, session id, schedule id and occurrence from the session event. A global same-name decoy is shadowed. |
| 5 | Proof and design adjustments | **Assumptions pass** (see below), with the specific gaps: text-line metadata parsing, standard `runtime-context` message in fresh sessions, missing-preset validation gap, receipt/tool race, per-Watch source-scope limitation, and the current Fishball child profile having only `gmail-imap` configured. |

## 1. `ctx.schedule.create`: signature, validation, record, events, receipts

### Exact native API

`@deepseek-ai/dsh-schedule` (`src/index.ts:424-449`, `src/types.ts:344-410, 458-497`):

```ts
ctx.schedule.create(
  {
    title: string,                         // trimmed, non-empty, <= 120 characters
    prompt: string,                        // trimmed, non-empty
    timing: { kind: 'rrule', rrule: string },
    target: {
      kind: 'new',                         // fresh Session for every delivery
      create: { cwd?: string, agentPreset?: string },
    },
  },
  actorSessionId?: SessionId,              // optional; omit for a silent coordinator
  signal?: AbortSignal,
): Promise<ScheduleCatalogEntry>
```

The Remote form is `ctx.remote.schedule.create(request, signal)` / decorated `remoteCreate`; it passes no actor session. The management API is Host-wide and does not itself perform task-level authorization. Stock model tools are separate (`dsh-tool-schedule`).

### Validation found in source (and confirmed live)

- `title`: `scheduleTitle()` requires a string, non-empty after trim, ≤ 120 chars (`dsh-schedule/src/domain.ts:135-144`).
- `prompt`: trimmed, non-empty; **no 16 KiB limit in Schedule** — Fishball must enforce its own prompt cap. (The 16 KiB cap in the design is not a host validation.)
- `timing` must have exactly `kind` and its matching selector (`dsh-schedule/src/update.ts:12-19`). For `rrule`:
  - two lines only: one `DTSTART` line then one `RRULE:` line (`dsh-util-time/src/rrule.ts:151-170`);
  - `DTSTART` is either `DTSTART:YYYYMMDDTHHMMSSZ` or `DTSTART;TZID=<IANA or UTC>:YYYYMMDDTHHMMSS`; TZID must be valid;
  - supported RRULE parts: `FREQ, INTERVAL, COUNT, UNTIL, WKST, BYSECOND, BYMINUTE, BYHOUR, BYDAY, BYMONTHDAY, BYYEARDAY, BYWEEKNO, BYMONTH, BYSETPOS` (`rrule.ts:52-55`);
  - `UNTIL` must be an absolute UTC date-time ending in `Z`; `COUNT` ≤ 1000; `COUNT` and `UNTIL` cannot both appear; at most 10,080 candidates in one FREQ period; DTSTART must have a strictly future occurrence for create (`rrule.ts:17-24`, `dsh-schedule/src/domain.ts:1196-1203, 1223-1237`).
- `target` (`dsh-schedule/src/index.ts:173-180, 672-691, 693-726`):
  - `new` requires the Host's `sessionController` creation provider (`requireSessionCreation()`); `create.cwd` and `create.agentPreset` must be non-empty strings when present;
  - **`agentPreset` is not resolved or validated at schedule create.** Only non-empty is checked. Proof created an active schedule with `agentPreset: "preset-that-does-not-exist"`; an empty string rejected with `invalid_rule` (`target create cwd and agentPreset must be non-empty when present.`). At delivery, `sessionController.create -> composeAgent -> agentPresets.resolve()` throws `agent-preset/not-found`/`agent-preset/invalid` (`dsh-api-session-controller/src/agent.ts:263-275`). Fishball should call `agentPresets.resolve('fishball-watch')` before writing its Watch intent/schedule.
- `new` target creation is lazy: no Session exists at `schedule.create`; the first due occurrence creates a fresh Session with the reserved id.

### What the stored/returned schedule record contains

Live `create()` result keys (`spike/evidence.json` `checks.created`):

`createdAt, id, kind, prompt, rrule, scheduledAt, status, target, title, updatedAt, involvedSessionIds`.

- `id`: host-generated `schedule-<uuid>`.
- `kind: "rrule"`, canonical two-line `rrule`, `scheduledAt` = next committed occurrence in canonical UTC (`2026-12-22 09:00 Pacific/Auckland` became `2026-12-21T20:00:00.000Z`).
- `target` stays `{ kind: "new", create: { cwd, agentPreset } }` (it does not change to a session target, unlike `new_once`).
- `involvedSessionIds`: for `new` it excludes the creating actor (and all delivered Sessions). Proof with no actor: `[]`.
- No `lastDelivery` before first delivery. `pendingDelivery` is internal task state and is **not** exposed on `ScheduleCatalogEntry` (`dsh-schedule/src/index.ts:733-745`).
- After delivery, `view`/`catalog` add `lastDelivery { scheduledAt, deliveredAt, messageId, targetSessionId }`; a recurring task advances `scheduledAt` and remains `active`, or becomes `ended` after its last occurrence. Proof's `COUNT=1` task became `ended`.

### `schedule/changed`, delivery receipts, history

- `schedule/changed` is a Host event with **no payload**: `ctx.on('schedule/changed', () => ...)`, declared `@mode emit` (`types.ts:635-641`, `index.ts:644-655`). It fires after every durable task write: create/edit/delete, pending-delivery reservation, delivery receipt, and inactive deletion. Listener exceptions are logged/swallowed. It is a notification, not a transaction participant; coordinator must re-read `catalog`/`view`/`history`.
- Delivery sequence (`runtime.ts:233-318, 450-535`): for a `new` target, runtime first creates a reserved session id and durably stores `pendingDelivery` (emits `schedule/changed`), then creates the Session (`sessionController.create({sessionId, cwd, agentPreset})`), enqueues the schedule user message, awaits `ctx.sessions.flush()`, and finally commits the receipt (`lastDelivery`, `deliveryHistory`, advanced/ended record) and emits `schedule/changed` again.
- Proof snapshots on `schedule/changed` for our schedule: first event had `status: active`, `lastDelivery` absent and `targetSessionId: null`; second had `status: ended`, `lastDelivery.targetSessionId = session-…`, `lastDelivery.scheduledAt = 2026-12-19T12:51:54.000Z`. This confirms the reservation and receipt commits are separately observable.
- Receipt shape (`dsh-schedule/src/types.ts:396-418`): `{ scheduledAt, deliveredAt, messageId, targetSessionId }` plus optional `prompt` snapshot in `history` records. Proof `history({ id, limit: 10 })` returned newest-first `records: [{ scheduledAt, deliveredAt, messageId, targetSessionId, prompt }]`, `earlierRecordsUnavailable: false`, `earlierRecordsPruned: false`, retention `{days:30, records:200}`. History limit is 1..100; retention is configurable (`deliveryHistoryDays` default 30, `deliveryHistoryRecords` default 200).
- **Created session id availability to Fishball/coordinator:** not in `schedule.create` result; not visible during the pending reservation phase; available only after the receipt commit as `view({id}).lastDelivery.targetSessionId` or `history({id, limit}).records[0].targetSessionId` (and `messageId`, `scheduledAt`). `new` deliveries do not add the created Session to `involvedSessionIds` (`runtime.ts:422-437`), so change notices are not sent to it.
- Avoid passing the manager session as `actorSessionId` for coordinator schedule calls. If supplied, it is added to `involvedSessionIds` (`index.ts:183-195`) and later edits/deletes can inject `[SCHEDULE CHANGE]` notices into that live manager session (`index.ts:752-778`). Calling without `actorSessionId` keeps Watch operations silent to chat; `schedule/changed` still reaches Host listeners.
- Watch prompt identity: the schedule record's `prompt` contains the compiled prompt (and can contain the stable `watch_id` marker). `catalog()` exposes `prompt`, enabling reconciliation by marker before `hostSchedule.scheduleId` is committed.

## 2. Delivered message metadata and reliable `watch_finish` binding

### Actual message shape

Schedule constructs `createUserMessage({ content: [{type:"text", text}], source: { kind: "schedule" } })` (`dsh-schedule/src/runtime.ts:385-399`). A `new` target always uses one-shot framing (never the recurring batch framing):

```text
[SCHEDULE REMINDER]
This is a scheduled message from the user
schedule_id_json: "schedule-…"
occurrence_at: 2026-12-19T12:51:54.000Z
reminder_prompt_json: "<the stored prompt>"
```

Rendering is in `dsh-schedule/src/domain.ts:1160-1170`; recurring batch framing for reused sessions is `[SCHEDULE REMINDER BATCH]` + `reminders_json: [{schedule_id, occurrence_at, reminder_prompt}]` (`domain.ts:1177-1193`).

Important correction to the design wording: these are **text lines inside the user message content**, not structured metadata properties. Proof's `watch_finish` saw message keys exactly `content, id, role, source`; `source` was exactly `{kind:"schedule"}`. There is no `schedule_id_json`, `occurrence_at` or `metadata` property on the message object (`dsh-llm/src/message.ts:163-190`; `dsh-session/src/types.ts:303-310`).

The fresh Session log also contains a second `user/message` with `source: { kind: "runtime-context", form: "snapshot", sections: [...] }` (standard DSH runtime context: working directory, sandbox/approval policy, harness source checkout, Web URL). It is not chat/Watch history, but it means the fresh Session is not literally only the compiled schedule message; tools/sections come from the selected composition too.

### Can `watch_finish` reliably read it?

**Yes.** `ToolRunContext` receives `exec.agent` (the actual `Agent`), `exec.callId`, `exec.rootCallId`, `exec.signal`; the agent loop passes `agent: this` into `tools.execute` (`dsh-agent-loop/src/agent.ts:568-575`; `dsh-tools/src/contracts.ts:249-280, 342-367`). The tool can do:

1. `const agent = exec.agent`; reject if absent.
2. `agent.id` / `agent.session.id` is the Session id; `agent.session.header` gives `cwd`, `agentPreset`, `isSeeded`, no parent/delegation fields.
3. Read `agent.session.snapshotEvents()`; select the `user/message` event whose `data.source.kind === "schedule"` (in a `new` Watch Session there is exactly one; do not simply take the last `user/message`, because `runtime-context` follows it).
4. Join text blocks and parse the host-rendered lines: `schedule_id_json` with `JSON.parse` (JSON string), `occurrence_at` raw ISO string, optionally `reminder_prompt_json` with `JSON.parse`. Do not read identity from model arguments.
5. Bind `schedule_id` to the board Watch (`hostSchedule.scheduleId`), `occurrence_at` to a delivered occurrence for that schedule, and session id to `schedule.history` receipts (`targetSessionId`, `messageId`, `scheduledAt`).

The host sets `source.kind = "schedule"` and these lines; the model cannot rewrite the session log or forge `source`. Model arguments are untrusted and must be ignored for identity. Proof passed spoofed `watchId`, `runId` and `occurrenceAt` arguments and the handler still derived the true schedule id/occurrence from the session event.

**Fallback/receipts:** the delivery receipt has `targetSessionId`, `messageId`, `scheduledAt`, `deliveredAt`; `history({id, limit})` returns those plus the prompt snapshot. The session event's `data.id` is the delivered message id (MessageId) matching the receipt's `messageId`; `watch_finish` can also report that message id/session id and let the coordinator reconcile via `schedule.history`, never trusting model-supplied watch/run ids. If the tool cannot get a receipt match (e.g. receipt not yet committed), return a retryable refusal or wait bounded; do not accept an unrecorded occurrence.

**Race noticed in source (worth designing around):** runtime calls `agent.followup(message)` before awaiting `sessions.flush()` and committing the receipt (`runtime.ts:385-399, 297-305`). A very fast model/tool could call `watch_finish` before the receipt is durable. In real runs the model latency makes this unlikely, but tests with scripted models can hit it. Recommended: `watch_finish` verifies/wait for the matching `schedule.history` receipt (bounded) or the coordinator accepts the finish into a pending state only after receipt confirmation; the fallback match is `schedule.history` record with `targetSessionId === exec.agent.id` and `scheduledAt === occurrence_at`, optionally `messageId === event.data.id`.

## 3. Defining `fishball-watch` and enforcing the tool root

### Fishball composition pattern today

`dsh-fishball/packages/core/cordis.patch.yml:112-209` inserts three presets with `@deepseek-ai/dsh-agent-preset`: `fishball` (native root `fishball-core/tool-registry`, read/read_image fs, native ask-user, compaction), `fishball-task` (task root, fs with write, bash/pwsh, compaction), `fishball-project` (project root, read-only fs, compaction). Each preset row has `config: { id, name?, description?, order?, plugins: [...] }`; preset child plugin names resolve from the profile's package resolution (e.g. `fishball-core/tool-registry`, `fishball-consultant/advisor`).

`dsh-fishball/packages/core/src/tool-registry.js:77-153` is the current custom-root pattern: `FishballToolRegistry extends NativeToolRegistry` filters `getAll(scope)` and `get(name, scope)` by exact denied names, and `mountRoot()` calls `ctx.tools.setRoot(root)`. `amenities/watchdog/cordis.patch.yml:10-19` shows the minimal preset with just `@deepseek-ai/dsh-tool-registry-native`; `amenities/consultant/src/advisor.js:20-23` shows `ctx.tools.restrict({ allow: [] })` + an empty root for a tool-less preset.

For Watch, add a new row (order after existing Fishball presets, not default) in the bundle patch, e.g. in `dsh-fishball/packages/core/cordis.patch.yml` (mirror the existing pattern in taskboard's own patch if standalone taskboard composition needs it; do not install both patches as separate direct bundles):

```yaml
- id: preset-fishball-watch
  name: '@deepseek-ai/dsh-agent-preset'
  config:
    id: fishball-watch
    name: Fishball Watch
    description: Scheduled fresh-session Watch checks with read-only tools.
    order: 920
    plugins:
      - id: watch-tool-root
        name: fishball-taskboard/watch-tool-root
      - id: watch-tools
        name: fishball-taskboard/watch-tool
```

(The package/subpath names are an implementation suggestion; current `amenities/taskboard/package.json:20-24` only exports `.`, `./client`, `./package.json`, so the new plugin files/exports/files list must be added.)

### Root enforcement that actually hides tools

- Mount a `NativeToolRegistry` subclass in the preset scope, with an exact allowed-name set, and filter both `getAll(scope)` and `get(name, scope)`:

```js
class AllowlistToolRegistry extends NativeToolRegistry {
  #allowed
  constructor(allowed) { super(); this.#allowed = allowed }
  getAll(scope) { return super.getAll(scope).filter(tool => this.#allowed.has(tool.name)) }
  get(name, scope) { return this.#allowed.has(name) ? super.get(name, scope) : undefined }
}
ctx.tools.setRoot(new AllowlistToolRegistry(EXACT_ALLOWED_NAMES))
```

- This is what the proof used; the model saw exactly the allowed names and a direct model call to a registered but non-allowlisted `mcp__gmail__send_email` failed before execution with `unknown tool "mcp__gmail__send_email"; tools you can call directly: …`. No denied tool body ran.
- `ctx.tools.setRoot()` selects the root for the calling scope; one root per scope; it includes live registrations the scope sees; root must not include/read `ctx.tools` (`dsh-tools/src/index.ts:414-474`). A root plugin may be mounted in a preset; preset revisions are eagerly activated once and shared by Agents selecting that preset (`dsh-agent-preset-registry/src/index.ts:145-164, 204-215`, `dsh-tools/README.md:82-91`).
- Why a custom root rather than relying only on `ctx.tools.restrict({allow})`: `restrict()` is scoped, but `allow` names must be inherited **at call time** (`restrict` throws on unknown inherited names), restrictions do not apply to the scope's own registrations, and `run_code` cannot be named. Presets activate eagerly at Host start, while MCP tools may connect/register later; a static `allow` list can fail preset activation or miss late tools. A custom root with a plain static name set accepts names before they exist, hides unknown/missing ones, and filters every query. `restrict({deny: [...]})` is still useful as defense-in-depth for known names, since `deny` accepts not-yet-present names (`dsh-tools/src/index.ts:262-296`).
- Do not mount `dsh-tool-fs`, bash/pwsh, terminal, subagent, skill, PTC, CUA, schedule, or taskboard tool rows in this preset. The allowlist root hides them even if a Host/global row or another composition layer registers them. The preset should select a native root (not PTC) so `run_code` is not exposed unless explicitly allowed (and `run_code` is reserved/never allowed by `restrict`).

### MCP limitations and classification

- `dsh-mcp-client` registers each MCP tool on `ctx.tools` under public name `mcp__<serverName>__<rawName>` (`dsh-mcp-client/src/tools.ts:155-161, 257-296`). `serverName` is the manager's server key (`dsh-mcp-manager/src/index.ts:44-50, 86-90`). Public name is normalized to `[A-Za-z0-9_-]`, max 64 chars; if lossy normalization/truncation occurs, a 12-hex SHA-256 suffix is appended. Use `publicToolName(serverName, rawName)` (or inspect the registered name) rather than guessing raw names.
- MCP tool definitions preserve only name, description, inputSchema, outputSchema and call behavior (`dsh-mcp-client/src/tools.ts:431-452`). MCP annotations/read-only hints are **not** carried into `ToolDefinition`; there is no DSH tool classification/metadata for read-only vs write. Read-only enforcement must be an explicit Fishball manifest of exact public tool names per source/account; fail a source closed when its tool is absent or its manifest is missing. Also verify raw connector schemas/behavior; name-based classification is only as good as the manifest.
- On-demand MCP (`toolLoading: "on-demand"`) hides tools behind `mcp__<serverName>__load_tools`; its loader registers loaded tools into the calling Agent's own scope and its catalog lists all server tools (`dsh-mcp-client/src/tool-loading.ts:56-69, 109-163`). For a predictable exact allowlist, require eager loading for Watch sources. If on-demand is unavoidable, do not allow the loader unless the allowlist root also filters the loaded names (proof did not exercise on-demand); simplest and safest is eager loading.
- MCP server instructions are registered as a system-prompt section `mcp:<server>` independently of the tool root (`dsh-mcp-client/src/server-context.ts:28-43`). Hiding tools does not retract server instructions. This is untrusted literal data; consider filtering unrelated/undesired server instruction sections in the Watch preset if strict prompt isolation is required.
- Current Fishball child profile: `mcp-manager` config has one enabled stdio server key **`gmail-imap`**; no Slack or calendar server entries were present in the profile patch. Actual Gmail tool names were not probed (avoiding credentials/network). Slack/calendar sources currently cannot be selected until their MCP servers and vetted tool manifests are added to the Fishball child profile. The main DSH/Fishball processes were not touched.

### Root limitation per Watch / selected sources

`fishball-watch` is one preset revision shared by all Watch Sessions: a static root allowlist is the same for every Watch. If a Watch selects only Gmail, the root still exposes other vetted read-only tools (e.g. Slack/calendar) if they are in the union allowlist. This preserves the security boundary (no writes/mutations) but does not enforce “only the selected sources” at the tool boundary. To enforce per-Watch source selection, the root/tool layer needs per-Agent filtering (e.g. map agent scope/session to the Watch's selected source manifest, or a Host-side `tools/pre-execute`/guard that checks `exec.agent` against the Watch's sources), or the design must explicitly accept a union of read-only tools with prompt-level source selection. Also note Watch root filtering applies to declarations and dispatch through the selected root; it does not remove static system-prompt sections added by host rows/persona/skills — don't mount those rows in the preset.

## 4. Registering `watch_finish` and available context

Yes. In a preset child plugin:

```js
const tool = defineTool({
  name: 'watch_finish',
  description: 'Finish the scheduled Watch check and report the outcome.',
  parameters: { status: { type: 'string', required: true }, /* reply/coverage/unavailable fields */ },
  output: { schema: { type: 'json' }, render: (_args, value) => [{ type: 'text', text: JSON.stringify(value) }] },
  async execute(args, exec) {
    // identity comes from exec.agent / session; never from args
  },
})
ctx.tools.register(tool)
```

`ctx.tools.register()` in the preset scope registers the tool for every Agent bound to that preset revision; registrations are effect-scoped and stay until plugin unload. A same-scope registration shadows a global decoy of the same name (proof verified: global `watch_finish` decoy was never called). The preset plugin `ctx` is the preset plugin context; proof `ctx.get('schedule')` returned the Host `ScheduleService` (with `.history`) from inside the preset tool, so a preset-scoped tool can reach Host services. For Fishball board access, expose the Watch coordinator through a Host-scope service provided by the taskboard row (e.g. `ctx.provide('fishballWatch', port)`) and read it on each call; do not capture only a transient value. The taskboard row currently holds its bound service locally and does not provide a Host service (`amenities/taskboard/index.js:68-118, 194-198`), so this is a real implementation addition.

Context available in `execute(args, exec)` (verified in proof):

- `exec.agent` actual Agent; `exec.agent.id === exec.agent.session.id`.
- `exec.agent.session.header`: `id`, `cwd` (canonical path), `agentPreset: "fishball-watch"`, `isSeeded: false`; no `delegationDepth`/`parentSession` for a fresh scheduled Session.
- `exec.agent.session.snapshotEvents()`: current `user/message` with `source.kind === "schedule"`, its `id` (MessageId), and host-rendered text lines; also tool/message history for this fresh Session.
- `exec.callId`, `exec.rootCallId`, `exec.signal`; model-supplied `args` (untrusted; proof confirmed spoofed `watchId`/`runId`/`occurrenceAt` were passed through as args but did not affect derived identity).
- `ctx.get('schedule')` available in preset child plugin (proof); Host-provided board service would be the normal coordinator path.

Note preset plugins run in a scope; if a preset plugin provides its own service, it must use an isolate realm or preset mount rejects leaked services (`dsh-agent-preset-registry/src/mount.ts:59-82, 204-215`). `watch_finish` doesn't need to provide a service; it consumes Host/board services.

## 5. Live isolated proof results

Evidence: [`spike/evidence.json`](spike/evidence.json) (run 2026-12-19T12:51:48Z–12:51:54Z UTC; runtime `~/.dsh` sibling version path above; no secrets included; temp home under `/private/tmp/watch-spike-…` was deleted).

| Check | Result |
|---|---|
| Shipped web profile boots with new `fishball-watch` preset row | ✅ preset listed, `broken: null` |
| Design-shaped RRULE `DTSTART;TZID=Pacific/Auckland:…` + `BYHOUR=9..20;BYMINUTE=0;UNTIL=…Z` accepted | ✅ canonical record, next occurrence `2026-12-21T20:00:00.000Z`; deleted before firing |
| `target: {kind:"new", create:{cwd, agentPreset}}` stored and honored | ✅ target stayed `new`; created fresh session `session-1ac56…` |
| Missing preset rejected at create? | ❌ **accepted active**; empty preset rejected. Coordinator must pre-resolve preset. |
| Real timed delivery via `ScheduleService` | ✅ due → fresh Session, no existing session target |
| Fresh Session identity | ✅ `agentPreset: fishball-watch`, `cwd`, `isSeeded: false`, no parent/delegation; no earlier chat/brief/run messages |
| Delivered schedule message | ✅ `source.kind: schedule`; text has `schedule_id_json`, `occurrence_at`, `reminder_prompt_json`; message keys only content/id/role/source |
| `schedule/changed` event sequence | ✅ reservation event: active/no lastDelivery; receipt event: ended/lastDelivery with targetSessionId |
| Receipt/history `targetSessionId` matches tool session | ✅ `lastDelivery.targetSessionId === session.id`; history record has prompt snapshot and same messageId |
| `watch_finish` sees only exact allowlist at model request | ✅ all three requests offered exactly: `mcp__calendar__list_events`, `mcp__gmail__read_message`, `mcp__gmail__search_emails`, `mcp__slack__search_messages`, `watch_finish` |
| Model attempts denied write/MCP send tool | ✅ model call to `mcp__gmail__send_email` returned `unknown tool …` (error), did not execute; no fake denied tool ran |
| Global `watch_finish` decoy | ✅ preset-scoped `watch_finish` shadowed it; decoy never called |
| Spoofed identity args ignored in handler | ✅ derived schedule id/occurrence from schedule user message; receipt occurrence matched |
| Host `schedule` visible from preset tool | ✅ `ctx.get('schedule')` returned ScheduleService |

### Design assumptions vs adjustments / gaps

1. **Wording:** replace “metadata appended … (`schedule_id_json`/`occurrence_at`)” with “host-rendered text lines in the `schedule`-sourced user message; no structured metadata field.” `watch_finish` should filter `user/message` events by `source.kind === "schedule"` and parse JSON line fields; ignore model identity args. This holds in practice but is string parsing of a host-stable format.
2. **Fresh-session content:** DSH appends standard `runtime-context` (cwd, sandbox/approval policy, harness path, web URL) as an additional user-role context snapshot. No chat/task/prior-run data, but the prompt is not literally only compiled prompt+note. Decide whether to accept this baseline or filter runtime-context sections for Watch; if the design claims “no extra context at all”, adjust it.
3. **Session id discovery:** create response and pending phase do not expose the created session id; use receipt/history after `schedule/changed` and handle the pre-receipt tool-call race. Do not depend on `involvedSessionIds` for `new` (it stays empty of created sessions).
4. **Preset existence:** DSH does not validate `agentPreset` at schedule create. Fishball must resolve/validate `fishball-watch` first; otherwise the Watch can be armed and only fail at delivery. Treat delivery failure as lifecycle error with no chat side effect.
5. **Tool root scope:** custom root works for exact allow/deny at declaration and dispatch, but is shared per preset revision. Per-Watch selected-source enforcement needs dynamic per-session filtering or an explicit decision to allow the union of vetted read-only tools. MCP read-only classification requires Fishball's own manifests; no host metadata; on-demand loader and MCP server instruction prompts are caveats.
6. **Silence:** call `ctx.schedule.create/edit` without `actorSessionId` from the coordinator; otherwise the manager Session enters `involvedSessionIds` and gets silent `[SCHEDULE CHANGE]` notices on later edits/deletes (which would pollute chat context).
7. **Status reconciliation:** `schedule.view` can become `ended` immediately after final delivery (proof `COUNT=1`), while a recurring schedule with future occurrence stays `active`. Watch coordinator must reconcile ended/UNTIL and pause/delete via pinned `expectedUpdatedAt` as designed.

## Recommended next steps for parallel development

1. **Preset/tool-root slice:** add `preset-fishball-watch` row in core patch (+ taskboard patch mirror/decision), add taskboard package subpath plugins: allowlist root + `watch_finish` registration; expose Host-scope board/Watch port from taskboard row; write unit tests for exact allowlist (native/MCP writes, schedule/taskboard/message/subagent hidden; unknown tool refused; decoy shadowed).
2. **Coordinator/schedule slice:** implement Watch coordinator in taskboard: pure cadence compiler (RRULE + UNTIL), create/edit/pause/resume/delete calls with `actorSessionId` omitted, `agentPresets.resolve('fishball-watch')` precheck, `schedule/changed` reconciliation via re-read, receipt/history binding by targetSessionId/messageId/scheduledAt, bounded handling of tool-before-receipt race, prompt marker reconciliation by `catalog()`.
3. **Watch tool binding slice:** implement `watch_finish` validation (session event source filter, host schedule id/occurrence, duplicate finish, Watch state), ignoring model args; test against the proof fixture and with real coordinator.
4. **Source manifests/profile:** build explicit exact-name read-only manifests for actual connectors; confirm Slack/calendar MCP entries in Fishball child profile; probe/list actual gmail-imap tools in an isolated profile (no secrets committed), settle eager vs on-demand and server-instruction prompt filtering; decide per-Watch vs union tool visibility.
5. **Design doc update:** record the text-line metadata reality, runtime-context presence, per-preset root scope, missing-preset precheck, and silent actor rule in `docs/design/watch-redesign/README.md` §3.4/§3.5/§3.7 before parallel implementation.

## Post-audit implementation notes (split/WATCH-FIX)

The independent audit found fail-open gaps in the initial integration; the fix branch closes them without changing the host capabilities above:

- **Live source health:** the coordinator resolves connected MCP server keys from `ctx.get('mcpManager').list()` and the registered public tool definitions from `ctx.get('tools').getAll()` on each create/finish/inspect/reconcile/read-model check. A missing service/tool/schema fails closed. The Gmail manifest pins the inspected mcp-email-server 1.17.0 input-schema SHA-256 digests and `account_name: "personal"` at the tool root; schema drift hides the tool and marks the source unclassified. The pin was inspected offline from the cached 1.17.0 wheel source without credentials or network.
- **Prompt isolation:** `fishball-taskboard/watch-tool-root` installs a preset-scoped `system-prompt/assemble` waterfall filter. Only vetted preset sections (currently none) survive, so global deployment sections and every `mcp:<server>` server-instruction section are removed from Watch Sessions; the compiled schedule prompt and standard runtime-context snapshot remain.
- **Finish identity/dedupe:** the finish tool captures provider ids from the Session's recorded MCP `tool/result` events; fingerprints use only those trusted records (model evidence claims that disagree are refused; the evidence-free fallback applies only when no provider id was recorded). `found` requires complete selected-source coverage like `none`.
- **Failure/race reconciliation:** catalog errors fail closed; duplicate/orphan marker schedules and stale conversion intents are cleaned up by reconcile; Watch reports are durable project-level records, pending reports are a bounded FIFO of immutable event snapshots, and a pending Host pause runs independently of notification delivery holds.

## Re-audit fix notes (split/WATCH-FIX2)

The independent re-audit of split/WATCH-FIX found a B3 residual and four moderate/minor issues; this branch closes them by root cause:

- **B3 provider correlation:** collector collapses message_id/thread_id/email_id aliases of one result object/record into one preferred per-message id with aliases, captures sender/subject/date/conversation metadata, and forwards all through the finish plugin and Host port. Claimed ids are parsed only from explicitly keyed evidence (never a bare email display string) and must match the claimed record's metadata to the reported reply fields; mismatched/other-message claims and ambiguous omitted-id lookups are refused.
- **Catalog outage settlement:** reconcile catches catalog unavailability but still settles pending notifications, committed pause intents (including the Owner Stop latch case) and interrupted receipts; only marker/duplicate/orphan/Host-pause-marker reconciliation is scoped by the catalog failure, and the operation still reports fail-closed `watch-schedule-failed`.
- **Conversion retry stale adoption:** a reused durable watch id adopting a surviving marker schedule now patches the Host title/prompt/timing to the new definition before the board commit; edit failure/conflict leaves the durable intent for reconcile cleanup instead of committing a mismatched board.
- **Timezone-only Host drift:** drift comparison covers DTSTART TZID + local start time and the RRULE line (ignoring only the DTSTART anchor date), so timezone-only edits are repaired.
- **Pending queue and legacy snapshot:** a full 100-intent FIFO refuses new found finishes retryably (`pending-full`) without dropping oldest intents; a legacy single-slot pending item persists its immutable report snapshot before the first enqueue attempt so retries after task mutation resend the same payload.
- **Persistence and bounded Host calls:** `watchConversions` is validated in the store schema (optional for pre-existing boards/migration), counted in content revision, included in `emptyDoc`, and pruned when its task is removed. `schedule.catalog` and `schedule.view` awaits are wrapped in the shared cancellable timeout; hung calls fail closed without pinning the coordinator queue.
- **Verification note:** the Gmail manifest schema digests remain an offline-pinned oracle (properties/derivation independently asserted in tests); actual mcp-email-server 1.17.0 wire schema still needs isolated live-profile verification later (no credentials/network in this fix).

## Re-audit 2 fix notes (split/WATCH-FIX3)

The independent re-audit 2 on split/WATCH-FIX2 found one blocking edge in shared-thread identity, one catalog-outage cleanup gap and three minor/test gaps; this branch closes them by root cause:

- **Shared-thread identity (B3 edge):** provider record merging now joins candidates on a shared per-message id (message_id/email_id), or on a shared thread_id only when metadata proves the same message and the candidates have no conflicting per-message ids. Thread-only records merge only with matching metadata, and distinct per-message ids are never folded together, so two replies in one conversation keep stable canonical ids and distinct fingerprints.
- **Closed-task pending notifications during an outage:** reconcile cancels queued pending notifications and records the dropped state for closed tasks from store state before catalog-dependent cleanup, so a crash-persisted dropped Watch cannot deliver a queued report while the Host catalog is unavailable; marker/pause reconciliation still needs the catalog and is retried later.
- **Metadata wording and refusal hint:** metadata correlation normalizes repeated Subject:/Re:/Fwd: prefixes for conversation/subject comparison, compares sender by canonical address when available (falling back to display name), keeps genuine mismatches/rotation refused, and returns a fixed safe hint naming the mismatched metadata field (sender, conversation/subject, receivedAt) instead of only result.reply.evidence.
- **Conversion retry activation:** an adopted paused or ended Host schedule is updated with active:true before the board commit, and conversion refuses if the Host result is still not active, so the board never becomes active behind an inactive Host schedule.
- **Bounded schedule edits/deletes:** editSchedule and deleteScheduleEntry share the cancellable Host timeout/abort wrapper; reconcile threads its abort signal through drift repair, conversion cleanup and duplicate/orphan deletion.
- **Full-queue precedence regression:** duplicate and overlap checks remain ahead of pending-full backpressure and are covered by a direct full-queue test (duplicate/overlap outcomes are not replaced by pending-full).
- **Independent retest copy:** ran a copy of the WATCH-RETEST2 independent-check script (088f45fe1) with added shared-thread and dropped-task-outage cases: 48/48 checks passed (46 original checks unchanged, including B3 rotation/alias/mismatch structural expectations).
