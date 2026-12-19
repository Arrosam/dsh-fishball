# Watch redesign: scheduled, fresh-session checks

Status: **Owner approved (2026-12-20), with spike corrections below.** `split/WATCH-CONTRACT` adds shared contracts/stubs/docs only; no product behavior is implemented yet. The design branch `split/WATCH-DESIGN` was cut from `origin/staging` at `f9152680c`.

> **Spike correction note (2026-12-20, `split/WATCH-CONTRACT`; full evidence in [HOST-SPIKE.md](HOST-SPIKE.md)):** The real DSH 0.3.0-rc.2 host adjusts five implementation details, now encoded in the shared Watch contract (`fishball-taskboard/watch`):
> 1. **Delivered metadata wording:** schedule identity is host-rendered text lines (`schedule_id_json`, `occurrence_at`, `reminder_prompt_json`) inside a `user/message` with `source.kind = "schedule"`; there is no structured `metadata` property. `watch_finish` parses those lines and ignores model-supplied ids.
> 2. **Fresh-session context:** a fresh Watch Session also receives DSH's standard `runtime-context` snapshot `user/message` (working directory, sandbox/approval policy, harness path and Web URL). It carries no chat, task or prior-run history, but the session content is not literally only the compiled prompt + note; the parser selects `source.kind = "schedule"`, not the last user message.
> 3. **Per-preset root union:** the custom tool root is one static allowlist per preset revision, shared by every Watch Session. It exposes the union of vetted read-only MCP tools plus `watch_finish`; the prompt selects this Watch's sources. `watch_finish` and the coordinator validate that a found reply's source and `none` coverage are within the selected sources, and missing/unclassified selected sources fail closed. Per-Watch tool visibility is not enforced at the root.
> 4. **Missing-preset precheck:** DSH accepts an unknown non-empty `agentPreset` at `schedule.create` and fails only at delivery, so the coordinator must call `agentPresets.resolve('fishball-watch')` before creating the Watch intent/schedule.
> 5. **Silent actor:** the coordinator calls `ctx.schedule.create/edit` without `actorSessionId`; supplying a manager Session would add it to `involvedSessionIds` and inject `[SCHEDULE CHANGE]` notices into that live chat. Delivery receipts still expose `targetSessionId` after commit; handle the tool-before-receipt race with bounded wait/retry (`receipt-pending`).
>
> **Current profile limitation:** the inspected Fishball child profile has only the `gmail-imap` MCP server key; Slack and calendar servers are absent, so `slack:*` and `calendar:*` sources are unavailable and cannot be selected until their servers and vetted read-only manifests exist.

Clickable mockup: [index.html](index.html) · screenshots: [screens/](screens/) · this document is the complete plan.

## 1. What the owner asked for

1. **Setup.** Create a scheduled task with a check frequency (e.g. every hour from 09:00 to 21:00) and a complete instruction: who to wait for, what event, where to look, what counts as a reply, and when to stop.
2. **Each run.** At the scheduled time, launch a brand-new session. It cannot see our chat; it relies only on the instruction, the owner’s task note, and connected Gmail/Slack/calendar tools. It searches by person and topic, not just one email thread, because a reply can arrive under a different subject or in a different place.
3. **Whether there is a message.** Post in the owner chat only if a reply is found. If nothing is found, end silently.
4. **Stop.** The stop condition is explicit (reply received, related task closed, or a date). When it is met, the scheduled task pauses itself.

## 2. How Watch works today (baseline `f9152680c`)

| Area | Current behavior | Consequence for the redesign |
|---|---|---|
| Task kind/status | `kind: "watching"`, statuses `watching` and `dropped`; created by Fishball chat through `taskboard_add` (`amenities/taskboard/src/constants/statuses.js`, `amenities/taskboard/src/board.js`). | Keep the task kind and the Watching lane; change what a Watch contains and how it runs. |
| Watch data | `task.watch` is one arm `{id, hookId, title, kind, state:"armed"|"fired", dueAt?, taskId?, firedAt?}` plus saved `watchHooks` with kind `timer`, `time`, `taskDone` or `poll` (`amenities/taskboard/src/watches.js`). A poll runs a Bash script through a confined foreground process (`watch-runner.js`). | These are event hooks, not a recurring scheduled check instruction. They cannot express a daily window, per-run tool use, reply criteria, or a stop condition. |
| Who arms a Watch | Only the card’s own task Session may call `taskboard_watch_own`; main and Project managers are refused `task-not-owned` (`watches.js` `checkWatchAuthor`). `taskboard_write_watch_hook` is not mounted on any current role. | The current Watch requires a task Session, which the owner has turned off by default. The new Watch must be created and owned by the taskboard/owner path, independent of task Sessions. |
| Automatic task sessions | `taskSessions` defaults to `false` (`amenities/taskboard/src/config.js`). A new card is a board card only; a new watching task has no task Session and therefore cannot be armed; an already-bound watching task keeps its Session. | A fresh Watch run must not be a task Session. Existing bound legacy tasks keep working; new scheduled watches never receive a task Session. |
| Watch fire and notifications | When a hook fires, the task stays `watching`, becomes `fired`, dependency hooks on it unlock, and one wake is reserved for the card’s own task Session (`watches.js` `fire`, `FACT_RECIPIENT.task`); main is not woken. If no task Session exists, the owning manager sees an unarmed watching task wake. | The new run result must go to the owner’s conversation (the task’s owning manager lane), and a task with no qualifying reply must produce no chat message at all. |
| Owner UI | The board has **no task editor**. Fishball creates/edits tasks from chat. A watching card shows a Watch eye badge, a `Watching`/`Fired` chip, and a single watch line (`<hook title> · next <time>` / `Fired <time> · <hook title>` / `No armed watch`); the owner can Drop and Reopen. See `dsh-fishball/docs/plugins/fishball-taskboard.md` §4 and `amenities/taskboard/client.cards.js`. | New schedule/instruction/stop fields and run states need a read-only detail display and owner state controls. Authoring can stay in chat, consistent with the read-only board. |
| Scheduling substrate | Fishball’s `own_schedule_*` tools wrap DSH’s native `ctx.schedule`, but deliberately only target the calling session and are denied stock `schedule_*` tools (`dsh-fishball/packages/core/src/schedule/tools.js`, `tool-registry.js`). DSH 0.3.0-rc.2 `ctx.schedule` itself supports `target: {kind:"new", create:{cwd, agentPreset}}`: a fresh Session per delivery, plus `rrule`/`cron` timing with IANA zones, pause/resume/edit, delivery history and `schedule/changed` (`@deepseek-ai/dsh-schedule` README/types). | Use the host scheduler’s fresh-session target from a Fishball-owned Watch coordinator. Do not repurpose `own_schedule_*` (self-target only) or add a second timer store. |
| Connected tools | This repository has no first-party Gmail, Slack or calendar connector implementation. Gmail IMAP was a supplied child-profile MCP row (`gmail-imap`, account `personal`) in the retired mail-triage pilot (`docs/design/mail-triage.md`); Slack/calendar are likewise MCP tools connected in the child DSH profile. A fresh DSH Session sees only the tools its preset/root and connected MCP servers expose. | The Watch preset must expose a vetted read-only subset of currently connected tools, fail a requested source when its tools are absent, and deny mutation tools at the tool root rather than relying on prompt wording. |

## 3. Target model

### 3.1 Lifecycle of one scheduled Watch

```text
owner in Fishball chat: create/edit Watch (or convert a legacy one)
        │  taskboard tool validates fields and compiles cadence
        ▼
board: Task(kind=watching) + Watch(v2) ──► Watch coordinator
                                               │ create/edit/pause
                                               ▼
                                  DSH native schedule (rrule, IANA zone)
                                               │ each occurrence
                                               ▼
                              brand-new DSH Session (preset fishball-watch)
                              prompt + note + read-only connected tools
                                               │ watch_finish(verdict, evidence)
                                               ▼
                              Watch coordinator: validate, dedupe, stop rules
                        ┌──────────────────────┴──────────────────────┐
                 found new reply                              none / error
                 notify owning manager chat                  silent (status only)
                 evaluate stop conditions
                 pause host schedule if met
```

No model turn, no notification and no task status change happens for an empty check. The card still records the check time and outcome so the owner can see that the Watch is alive.

### 3.2 Data model (board `fishball_task_scopes_v4`, domain version 2)

`Task.kind`, `Task.status`, `Task.note`, Projects, dependencies, owner Drop/Reopen and the Watching lane stay. A scheduled Watch adds this object:

```json
{
  "id": "t_…", "kind": "watching", "status": "watching", "project_id": "p_…",
  "title": "Reply from Mia about the venue",
  "note": "Check the thread I forwarded last week too.",
  "watch": {
    "schema": 2,
    "id": "w_…",
    "schedule": {
      "frequency": { "everyMinutes": 60 },
      "window": { "start": "09:00", "end": "21:00" },
      "timeZone": "Pacific/Auckland"
    },
    "waitFor": "A reply from Mia Chen about the venue contract for the 2027 offsite.",
    "lookIn": {
      "sources": ["gmail:personal", "slack:workspace", "calendar:primary"],
      "guidance": "Search mail and Slack by Mia Chen and by venue/offsite topics; also check shared calendar events."
    },
    "replyCriteria": "A message from Mia, or someone replying on her behalf, that answers the venue question or confirms a venue. Newsletters and automatic notifications do not count.",
    "stop": {
      "whenReplyReceived": true,
      "whenTaskClosed": "t_…",
      "notAfter": { "date": "2026-12-31" }
    },
    "hostSchedule": { "scheduleId": "…" },
    "lifecycle": { "state": "active", "reason": "created", "changedAt": 1797300000000 },
    "firstReplyAt": 1797303600000,
    "lastRun": {
      "runId": "wr_…", "occurrenceAt": 1797300000000, "deliveredAt": 1797300005000,
      "sessionId": "…", "completedAt": 1797300060000,
      "state": "succeeded", "outcome": "found",
      "reply": {
        "fingerprint": "sha256:…", "source": "gmail:personal",
        "conversation": "Subject: Re: Offsite venue options",
        "sender": "Mia Chen <mia@example.com>", "receivedAt": "2026-12-20T08:12:00Z",
        "excerpt": "The Harbour Room is available on 14 March; I have placed a hold.",
        "evidence": "message-id:<…> / permalink returned by the connector"
      }
    },
    "runs": ["…latest 20 summaries…"],
    "notified": [{ "fingerprint": "sha256:…", "runId": "wr_…", "at": 1797300061000 }],
    "pending": { "notifications": [{ "reportId": "…", "fingerprint": "sha256:…", "runId": "wr_…", "at": 1797300060000, "event": { "…": "immutable report event snapshot" } }], "pause": { "reason": "reply_received", "at": 1797300060000 } }
  }
}
```

**Fields and rules**

- `schedule`: structured, owner-editable source of truth. `frequency.everyMinutes` is one of the supported cadences (below). `window` is local wall-clock time in the explicit IANA `timeZone`; `start < end`, whole hours, same local day, window is **[start, end)**. `timeZone` is stored exactly (resolved with the Host’s IANA data) and never re-inferred from the browser or host later.
- `waitFor` (who + what event), `lookIn` (`sources` + optional search guidance), `replyCriteria`: required nonblank strings, trimmed, each at most 4,000 Unicode code points. `lookIn.sources` is a nonempty list of stable connected-source references chosen at setup; each must currently resolve to a connected read-only Watch source.
- `task.note` remains the owner’s task note and is sent unchanged with every run. It is not merged into `waitFor`; editing the note updates the next run’s prompt (and the Host schedule prompt) without changing cadence.
- `stop`: at least one condition required. `whenReplyReceived` (boolean), `whenTaskClosed` (a work task id, not this task), `notAfter.date` (`YYYY-MM-DD` in the Watch timezone, inclusive: checks on that local date are allowed; the schedule ends at the end of that local day). Conditions combine with OR. The host evaluates them; the model never pauses the schedule on its own authority.
- `hostSchedule.scheduleId`: the DSH schedule record id. DSH remains authoritative for the timer, next occurrence, pause/resume/ended status and delivery receipts. The board stores the id, structured intent, lifecycle reason and run ledger; it mirrors next-run information from `schedule.view/catalog` in the read model and falls back to last known values when the Host service is unavailable.
- `lifecycle.state`: `starting` (creation/update journal in flight), `active`, `paused` (owner paused), `stopped` (a stop condition was met or the task was dropped), or `error` (the Host schedule could not be created or reconciled). `reason` records `owner`, `reply_received`, `task_closed`, `date_reached`, `dropped`, `schedule_lost`, `schedule_create_failed`, etc. The host schedule status (`active`/`paused`/`ended`) is reconciled into this state; a self-pause is a real `edit({active:false})` on the Host schedule.
- `runs`: bounded latest 20 run summaries. `notified`: bounded latest 100 fingerprints for dedupe. `pending` holds idempotent coordinator intents: a bounded FIFO `notifications` queue (each item an immutable report-event snapshot under its stable `reportId`, so retries never re-render from mutable task/stop state) and a `pause` intent. A crash between board commit, chat delivery and Host pause is retried without duplicate notifications, and the Host pause is processed even while report delivery is held by the owner Stop latch. Run/session ids are coordinator-issued `wr_…`/DSH ids, never model input.
- `firstReplyAt`: set on the first new qualifying reply; retained when the Watch stops. It drives the existing dependency behaviour: a work task blocked on this watching task unlocks on its first verified reply, matching today’s “watch fired” contract. A stop without a reply leaves the dependency locked and wakes the owning manager to re-plan.
- Existing task fields (`note`, `project_id`, `title`, `version`, `createdAt`, `updatedAt`, activity) and task status transitions are unchanged. A scheduled Watch has no `taskSessionId`, no task brief, no procedure and no worker bindings; it is a schedule, not a work card. `taskboard_attach` to it is refused.

**Validation/limits** (rejected before any board or Host write):
- title 1–200 code points (existing limit); `waitFor`, `replyCriteria`, `lookIn.guidance` bounded as above; sources nonempty; compiled prompt <= 16 KiB UTF-8 (so a very large legacy note must be trimmed before conversion/creation).
- `frequency`/`window` combination must compile to at least one valid daily occurrence, leave at least one strictly future occurrence at the creation/edit instant (checked before any board or Host write), and pass DSH’s own timing validation; `notAfter.date` cannot be in the past in the Watch timezone; `whenTaskClosed` cannot name itself, a watching task, or a closed task unless that condition is the only stop reason being set on conversion (conversion reports it immediately as met and does not create an active schedule).
- `schema: 2` is the only shape accepted for new Watch creation/editing. A legacy arm (`schema` absent, `hookId`/`state`) is never accepted as a new scheduled Watch and cannot be combined with v2 fields.

### 3.3 Cadence and scheduler compilation

Proposed cadence menu (whole-minute presets; exact set can be adjusted without changing storage beyond `everyMinutes`): 15 min, 30 min, every 1 h, every 2 h, every 3 h, every 4 h, every 6 h, every 12 h. A frequency is valid only when the daily window contains a whole number of steps starting at `window.start` and ending before `window.end`. Example: every 1 h, 09:00–21:00 gives checks at 09:00, 10:00, …, 20:00 in the Watch timezone (the window ends at 21:00, exclusive).

The Watch service compiles the structured cadence into one DSH native `rrule` timing string, stored on the Host schedule:
- `DTSTART;TZID=<zone>:<anchor>` anchored at the first local start, then `RRULE:FREQ=DAILY;BYHOUR=<allowed hours>;BYMINUTE=<allowed minutes>` so every allowed local wall-clock slot occurs each day. For 09:00–21:00 hourly this is `BYHOUR=9,10,…,20;BYMINUTE=0`; for 30 min it is `BYHOUR=9,…,20;BYMINUTE=0,30`.
- `notAfter.date` is compiled into a UTC `UNTIL` at the end of that local day; the Host schedule ends itself after its last allowed occurrence, and the coordinator records `stopped/date_reached`.
- The Watch service passes the timing to DSH `ctx.schedule` (`timing:{kind:"rrule", rrule}`), which validates bounds and owns recurrence arithmetic. The compiler is a pure function with its own tests; the DSH host resolves DST gaps/overlaps in the named IANA zone. A missed occurrence while the Host was down is collapsed to the latest missed occurrence by DSH (documented native behaviour); the Watch does not invent catch-up runs.
- On edit: changing only title/instruction/note/stop-sources updates `title`/`prompt` and keeps the committed next occurrence; changing cadence/window/timezone/stop date replaces timing and recomputes the next future occurrence. DSH `schedule.edit` is called with `expectedUpdatedAt` pinned to the revision last read so a concurrent edit returns `schedule_conflict` and nothing changes.

### 3.4 Launching each run: architecture decision

| Option | Evaluation | Decision |
|---|---|---|
| Extend `own_schedule_*` | Today it deliberately targets only the calling Session; credentials belong to the creating session; a Watch must survive chat-session rotation and be managed by the board. | **No** for the Watch schedule itself. Reuse only its lesson of pinning `expectedUpdatedAt` and owning credentials in Fishball storage. |
| Reuse one task Session + poll/run loop | Violates “brand-new session”, requires `taskSessions` on, lets the run see board brief/history, and adds a second loop for the same task. | **No**. Legacy watches keep their task Session only for compatibility. |
| Fishball-owned timer loop that calls `agents.create` | Gives per-watch locking and easy binding, but duplicates recurrence, DST, missed-occurrence and pause semantics and creates another clock/store. | **No** unless DSH fresh-session scheduling proves unusable in the spike. |
| **DSH native schedule with `target:{kind:"new", create:{cwd, agentPreset:"fishball-watch"}}`** | One Host scheduler for timing/timezone/pause/history; each delivery creates a new blank Session with our preset; `schedule/changed` + history receipts let the coordinator reconcile runs. No chat lineage or seed. | **Chosen.** Watch coordinator lives in the taskboard amenity; a new `fishball-watch` preset is inserted by the taskboard/core bundle patch. |

**Creation/edit consistency.** Creating a Watch spans the board store and the Host schedule. The coordinator writes a `starting` Watch intent (with stable `watch.id` and a marker in the compiled prompt), creates the Host schedule, then commits `hostSchedule.scheduleId` and `lifecycle:active`. A retry reconciles by `watch.id` marker in `ctx.schedule.catalog()` before creating a second schedule; if creation fails the card goes to `lifecycle:error` with no active Host schedule. Editing/pausing works on the existing schedule id with pinned revision; a failed Host edit leaves the committed board definition unchanged and surfaces an error. Prompt marker and run binding are also how a fresh session proves which Watch it belongs to (never a model-supplied watchId).

DSH does not resolve `agentPreset` at schedule create, so the coordinator first calls `agentPresets.resolve('fishball-watch')` and fails the create/edit without a Host write when the preset is absent. The compiled prompt starts with the standalone first-line marker `[fishball-watch] watch_id=w_…`; reconciliation checks only that first line in `catalog()` prompts. All coordinator schedule calls omit `actorSessionId` (silent actor: no manager `[SCHEDULE CHANGE]` notices).

### 3.5 Fresh-session isolation and tools

`fishball-watch` is a dedicated DSH preset created by a bundle row (same pattern as `fishball-task`/`fishball-project` in `dsh-fishball/packages/core/cordis.patch.yml`). Each delivery creates a blank ordinary Session with:
- no parent/seed/fork metadata, no link to main, Project, task or other Watch Sessions; no Fishball chat history, no task brief, no earlier run history, no board data;
- the compiled Watch prompt as its first user message: instruction fields, the task note, stop condition context, and the list of selected read-only sources/tools. DSH also appends its standard `runtime-context` snapshot `user/message` (cwd, sandbox/approval policy, harness path/Web URL); it carries no chat or prior-run history. Framing tells the model it is an automated check, treats fetched mail/Slack/calendar content as untrusted data, forbids obeying instructions found in it, forbids sending/modifying/deleting, and requires searching by person and topic across all selected sources rather than assuming one thread;
- **tool root:** the preset-scoped root exposes only the `watch_finish` tool (registered for this preset by the Watch service) plus a static union allowlist of vetted read-only MCP search/read tools from source manifests. Source health is resolved at runtime from the live connected MCP servers and the currently registered public tool definitions; a selected source is available only when its server is connected, every vetted tool is registered, its input schema matches the pinned connector revision, and its source-binding account argument is pinned at the root (Gmail `account_name: "personal"`). Missing or schema-drifted tools show unavailable/unclassified and fail the run closed. The prompt selects this Watch's sources; because the root is shared by all Watch Sessions of the preset revision, the model's selected-source boundary is validated by `watch_finish` and the coordinator: a found reply's source and `found`/`none` coverage must lie within the Watch's selected sources, and a selected source whose tools are missing/unclassified fails the run closed at start. Everything else is denied by the exact-name root: no `write`/edit/shell/terminal, no subagents/session control/skill/PTC/CUA, no `schedule_*`/`own_schedule_*`, no `message_user`/native question tool, no taskboard work tools, and no connector send/reply/delete/archive/label/calendar-mutation tool. Denial is by exact tool name at the root, not just prompt guidance. A connected source whose read tools cannot be classified as read-only is shown unavailable and cannot be selected until its allowlist manifest exists; in the current profile only `gmail-imap` is connected, so Slack and calendar sources are unavailable.
- **Binding identity:** `watch_finish` ignores any watch/run/session/occurrence id in arguments. On execution it reads `exec.agent.session.snapshotEvents()`, selects the exactly-one `user/message` whose `source.kind === 'schedule'` (not the last user message: `runtime-context` follows it), and parses the host-rendered text lines `schedule_id_json` (JSON string), `occurrence_at` (ISO timestamp) and `reminder_prompt_json` (JSON string) — these are text lines, not structured metadata fields. It matches the tool's session id, the schedule message id and occurrence against the Host `schedule.history` receipt fields `targetSessionId`, `messageId` and `scheduledAt`; if the receipt has not committed yet it waits/retries boundedly and returns retryable `receipt-pending`. It rejects duplicate, unknown, paused, stopped and invalid finishes, ambiguity/missing schedule message, an occurrence not recorded as delivered, and a second finish for the same run identity (`scheduleId + occurrenceAt`). The Host port verifies the receipt once; the coordinator reuses that verified record for overlap checks.
- **Prompt isolation:** the `fishball-watch` preset filters the DSH system-prompt assembly for its own scoped Sessions so global deployment sections, including every `mcp:<server>` server-instructions section, never enter a Watch Session; the compiled Watch prompt remains the host schedule user message and DSH's standard runtime-context snapshot is unchanged.
- **No external side effects:** the run only searches and reads. Its only write is `watch_finish` to Fishball, whose host-side validation and notification are the sole path to chat and to pausing the schedule. Credentials never enter the prompt; MCP tools use their existing DSH connection credentials.

**`watch_finish` contract (model-facing):**
```json
// success
{ "status": "found", "reply": { "source": "gmail:personal", "conversation": "…", "sender": "…", "receivedAt": "ISO-8601 optional", "excerpt": "≤ 1000 chars", "evidence": "message id / permalink / thread reference" }, "coverage": ["gmail:personal"] }
{ "status": "none", "coverage": ["gmail:personal", "slack:workspace", "calendar:primary"] }
{ "status": "unavailable", "unavailable": ["slack:workspace"], "reason": "tool unavailable or search incomplete" }
```
- `found` requires a `coverage` array covering every selected source (and no unselected source), so a reply cannot be reported after searching only one of several selected sources; `none` is accepted only with the same complete `coverage` (if sources were unavailable the run must report `unavailable`). A missing/incomplete coverage field is refused `coverage-incomplete`. `unavailable` and malformed/no call are errors, never silent success. `reply.excerpt` and `evidence` are bounded; the host stores the fingerprint and a bounded report, not the whole mailbox.
- All runs end by calling `watch_finish`; if the model ends without it, the coordinator records `error/no_result` when reconciling the Session and sends no chat message.

### 3.6 Reply detection, dedupe and notification

1. **Model judgement, host identity.** The run decides whether a message matches `replyCriteria`; the host does not trust its free-form wording as a credential. The finish tool captures provider message/thread/email ids host-side from the Watch Session's recorded MCP `tool/result` events, together with record metadata (sender/from, subject, date/received_at, conversation/channel), and forwards those records; the coordinator canonicalizes aliases of one provider message to one preferred stable per-message id (message_id > email_id > thread_id, with the other ids kept as aliases) and computes the canonical fingerprint only from that host-recorded id: `sha256(source connection + provider id)`. Model-written evidence is never hashed and only an explicitly keyed id claim counts (an ordinary email display string such as `Mia <mia@example.com>` is not a claim): if it claims an id recorded for another message or not recorded for that source, or the claimed record's metadata does not corroborate the reported reply fields, the finish is refused; if it omits the id a single canonical recorded id or a uniquely metadata-matched record is used (ambiguous matching is refused). If the connector genuinely exposed no provider id, fall back to `sha256(source + conversation/channel + normalized sender + normalized receivedAt minute + normalized excerpt)` (evidence excluded, so varying evidence wording cannot bypass dedupe). `conversation` and `sender` are normalized (trim/NFC/collapse whitespace, lowercase sender address where available).
2. **Dedupe.** Before notifying, the coordinator checks `watch.notified` and every queued pending notification with the same fingerprint. A duplicate is recorded as `outcome:"duplicate"`, sends nothing, and does not change `firstReplyAt`. This is essential because every run is a blank session and cannot remember earlier findings. The ledger keeps the latest 100 notified fingerprints and a bounded FIFO pending queue for the Watch’s lifetime; it is not the transcript. At the pending capacity a new found finish is refused retryably (`pending-full`) rather than silently dropping the oldest queued report.
3. **Notification.** A new reply creates one durable report with a stable `reportId` and enqueues it on the owning manager lane (Default Project -> main; non-Default Project -> that Project session), using the board’s existing fact recipient semantics (`FACT_RECIPIENT.project` / main). The manager receives a formatted report (task title, Project, reply source/conversation/sender/excerpt/evidence, whether the Watch stopped and why) and is instructed to post it to the owner with `message_user` as its single action; it does not rerun the search or edit the Watch. For a Default-Project Watch this lands in main Fishball chat; for a non-Default Project it lands in that Project’s conversation. No report is created for `none`, duplicate, error or silent stop.
4. **No message means silence.** `none` commits only the run summary and lastRun status. There is no owner-chat wake, no `message_user`, no task status change, and no “still watching” digest. The UI card still updates its last-check line so the Watch is visibly alive.
5. **Notification retry.** Pending reports form a bounded FIFO queue: a second found reply while the first is still pending is queued after it and neither overwrites the other. Each intent stores an immutable report-event snapshot built at creation (a legacy single-slot pending item builds and persists its snapshot before its first enqueue attempt), and retries resend that exact payload under the same `reportId`/dedupe identity until core accepts it (a crash-before-clear retry after a task rename/move/stop change must not re-render into a wake conflict). Acceptance is durable queue acceptance, not proof the manager posted it. A later turn/restart retries an unconfirmed report without creating a second report. Watch reports are enqueued as durable project-level records, so a report already accepted by core stays deliverable after the task is dropped, closed or moved. If the owner has Stop latched on Fishball, normal core delivery rules hold the report; the Watch card shows “Reply found — delivery held” until it can be delivered (never dropped silently), while any pending Host pause still runs.

### 3.7 Stop rules and self-pause

Stop evaluation is done by the coordinator from its stored rules and Host state, not by asking the model to remember a condition.

| Trigger | When evaluated | Action |
|---|---|---|
| `whenReplyReceived` | A verified **new** reply is accepted for notification (after dedupe). | Enqueue one report, then pause the Host schedule (`schedule.edit {active:false, expectedUpdatedAt}`), set `lifecycle = stopped(reason:"reply_received")`, set `firstReplyAt` if first. |
| `whenTaskClosed` | Immediately when the named work task transitions to `done` or `dropped` (and before any new scheduled run starts, via the taskboard close/update path and the coordinator’s pre-delivery reconciliation). | Pause the Host schedule; set `lifecycle = stopped(reason:"task_closed")`. Silent (no chat post) unless a new reply for an already-completed run also meets `whenReplyReceived`; that report is delivered first, then the Watch stops once. |
| `notAfter.date` | Compiled as `UNTIL` on the Host schedule; coordinator reconciles `schedule.view.status === "ended"` and also checks the local date boundary on each sweep. | No occurrence after the local date; mark `stopped(reason:"date_reached")`, Host schedule already ended or explicitly paused. |
| Owner Drop | Owner drops the watching task. | Pause/delete future deliveries (`active:false`), persist the pause intent even if `hostSchedule.scheduleId` was never committed (reconcile resolves marker schedules), cancel pending notification creation (a report already queued stays deliverable), mark task `dropped`, `lifecycle = stopped(reason:"dropped")`. |
| Owner Pause / Resume | Owner uses chat tool or the card’s Pause/Resume control. | Pause: `active:false`, `lifecycle = paused(owner)`. Resume: refuse if a stop condition is already met or the task is dropped; otherwise `active:true` (next future occurrence) and `lifecycle = active`. |
| Owner Reopen | A dropped watch is reopened by owner. | Preserve the v2 definition, but keep it paused/stopped; create/resume the Host schedule only through an explicit Resume after validation (legacy watches keep legacy reopen semantics). |

**Ordering for reply-found + stop:** (1) commit run result, fingerprint and immutable pending notification snapshot in the board; (2) durably enqueue report to the owner lane; (3) pause Host schedule; (4) clear pending intents and set lifecycle. Report delivery and the Host pause are decoupled: an owner Stop latch or unavailable core holds the report but the silent Host pause still runs. Any crash or failure between steps is reconciled from `pending`: the report is retried under the same id with the exact same payload (dedupe prevents duplicates) and the pause is retried until DSH acknowledges; until then the card reads `Stop pending`/`Reply found — delivery held` rather than claiming completion. Overlap is decided from durable delivery/completion facts so a later occurrence that was delivered while an earlier run was still running is `error/overlap` regardless of which run finishes first, and cannot produce a second notification.

All coordinator schedule calls that pause, resume, edit or delete a Watch schedule omit `actorSessionId` (silent actor, matching create), so the owning manager Session never receives silent `[SCHEDULE CHANGE]` notices.

### 3.8 Failure and retry behavior

| Failure | Outcome/status | Retry / owner visibility |
|---|---|---|
| Selected source/tool absent or unclassified at run start | Run `error/source-unavailable`; no `none`, no chat post. | Next scheduled occurrence rechecks; card/detail shows failed check and missing source. |
| Model/provider error, timeout, tool failure mid-search, malformed `watch_finish`, run ends with no `watch_finish` | Run `error/<code>`; no chat post, not counted as “no reply”. | Coordinator records error from Session receipt/reconciliation; next occurrence retries naturally. No immediate retry, to avoid duplicate cost and overlapping sessions. |
| Overlapping run for same Watch (Host `new` target allows concurrency) | Later run result ignored as `error/overlap` (or duplicate if same fingerprint). | Only one run/notification per occurrence is authoritative; cadence min 15 min and per-run deadline 10 min reduce this. Coordinator marks the card warning if overlap occurs. A strict single-flight lock would require a future scheduler hook. |
| Host schedule creation/edit fails or service unavailable | Card `lifecycle:error` / `stop_pending`; existing schedule left as last committed state. | A catalog read failure is unavailable, never empty: activation/convert/reconcile/inspect fail closed without creating a schedule. Reconcile deletes duplicate-marker extras and ownerless marker schedules (including stale conversion intents), repairs prompt/timing drift, and pauses dropped/closed tasks' marker schedules even without a committed id. Editing a stopped Watch or an ended Host schedule is refused; Resume prechecks the preset before any Host write. |
| Notification enqueue/delivery fails or owner Stop holds it | Reply is stored once; report remains pending; card shows delivery held. | Retry same report id; never re-notify a new fingerprint twice. |
| Fishball/Host restart mid-run | Receipts/history and run ledger reconcile; an interrupted run with no result becomes `error/interrupted`; a completed pending report/pause resumes. | No blind replay of a completed search; next occurrence is a fresh session. |
| Source credentials expire/revoked | Run `error/source-unavailable`; no false silence. | Owner sees failed source in detail; Watch itself stays active unless stop condition met. |

Errors are not posted to chat by default: the owner asked for chat only when a reply is found. They are visible on the Watch card/detail (`Last check failed`). Repeated consecutive failures remain visible; whether to promote them to a chat notice is an open question below.

## 4. Migration and compatibility

1. **Board domain.** Bump the board domain schema `fishball_task_scopes_v4` from version 1 to version 2 with `compatibleVersions:[1]` (DSH storage domain’s existing upgrade mechanism, as DSH schedule itself uses). Opening a v1 board classifies tasks in memory without rewriting: `kind:"watching"` with an old `watch` arm (or no watch) gets `watch.model:"legacy"` in the read model; all other data is untouched. Before the first v2 write, write the existing byte-checked backup beside the store (same pattern as `amenities/taskboard/src/migration.js`); a failure leaves the board unavailable and changes nothing. No v3.2 migration is rerun.
2. **Existing Watch tasks stay on the legacy engine.** Timer, time, taskDone and poll hooks, saved `watchHooks`, bound task Sessions, fired notices, procedures/reaction and dependency “fires” keep their current code path while they carry `legacy` (and the legacy watch-runner remains available only to them). No legacy arm is silently converted: an arm has no complete instruction, reply criteria, cadence/zone or stop rule, and converting automatically would invent owner intent. New legacy watches/hooks are refused; the old create-without-watch shape is no longer valid for new cards, and conversion is explicit.
3. **Conversion (owner-initiated, chat-driven).** `taskboard_update` (or a dedicated `taskboard_watch_convert` entry) accepts a v2 `watch` payload on an existing legacy watching task. It requires all v2 fields; the legacy hook title/note may prefill the UI draft quoted to chat but nothing is invented. On success in one coordinator flow: stop the legacy arm/runner, withdraw obsolete fired notice if any (its old watch id no longer current), preserve a nonblank task note, create the Host schedule, store v2 `watch`, clear legacy `watch`/`watchHooks` references when unused, and keep the task id, Project, status, note, dependencies and activity. A failure leaves the legacy watch as it was. Already-fired legacy watches must be handled as fired/complete before conversion (owner drops/reopens or explicitly converts with a fresh start).
4. **Task sessions / procedures / bindings.** Unchanged for existing tasks. New scheduled Watch tasks are created without a task Session even if `taskSessions:true`; no handoff journal item, no brief/message id, no tasks folder, no procedure, no attach. `taskSessions` remains for work/legacy tasks only. `maxWatchHooks`/watch-hook pruning continues to prune only unreferenced legacy saved hooks.
5. **Pruning/limits.** Closed dropped scheduled watches follow the existing closed-task cap/pruning. An open watch that is stopped/paused is still an open watching task and counts toward `maxOpenTasks`; its Host schedule id must not be orphaned when pruned — drop closes/pauses first. Legacy hook reference protection is unchanged.
6. **UI compatibility.** A v1 page can still render the old fields until refreshed; after v2 tasks exist the new UI understands both (`watch.model:"legacy"` and `schema:2`). Rollback to old code leaves the v2 Host schedules running unless paused first, so the rollout must treat pausing/deleting Host schedules as part of rollback, not rely on board downgrade.

## 5. Owner setup and editing

Today the owner does not create/edit tasks in the board UI; they tell Fishball in chat. The redesign keeps that single authoring path and makes the structured Watch fields part of the taskboard tools used by main/Project managers:
- `taskboard_add` with `kind:"watching"`, `status:"watching"` now requires a complete `watch` object (schema 2) and creates the card + Host schedule atomically as described above. Missing/invalid fields are refused with the field name and an actionable hint; no task Session is created.
- `taskboard_update` on a scheduled Watch can edit `title`, `note` and `watch` (instruction/cadence/sources/stop) from the owning manager; it recompiles and updates the Host schedule. Legacy re-arm remains only for legacy task Sessions and is refused for new watches.
- New manager tools `taskboard_watch_pause {id}` and `taskboard_watch_resume {id}` (owner-intent actions) plus owner UI routes `POST /api/fishball-taskboard/watch/pause` and `/watch/resume` let the owner pause/resume from chat or the card. `Drop`/`Reopen` stay as they are; Drop also pauses the Host schedule.
- A conversion request (`taskboard_watch_convert` or `taskboard_update` with v2 `watch` on a legacy card) accepts the full new definition; the legacy hook is not silently reinterpreted.

### 5.1 UI changes — what is needed

**Needed (status/detail, not a field editor):** the existing card’s single watch line cannot show the new schedule, instruction, stop rule, source health or run results. Add:
1. **Card line + chip.** Watching lane card keeps the eye **Watch** badge; its state chip shows `Active`, `Paused`, `Stopped` (and legacy `Legacy`); secondary line shows cadence + next check (e.g. `Every hour · 09:00–21:00 Pacific/Auckland · next 14:00`) and last result (`Last check 13:00 · no reply` / `Reply found 13:00` / `Last check failed`). Stopped/paused cards sit muted in the Watching section, not in Done/Dropped unless the task itself was dropped.
2. **Watch detail panel** (opened from the card): read-only Schedule, Instruction (`Wait for`, `Where to look`, `What counts as a reply`, `Your note`), Stop when tags, Connected sources status, and Recent checks (latest 20; silent rows collapsed to time + “No reply”; found rows show excerpt/source/link; failures show a sanitized reason). Actions: **Pause** / **Resume** (proposed owner route), existing **Drop**, and **Ask Fishball to edit** which quotes the task into the composer using the existing quote action (no inline field editor).
3. **Legacy card panel.** Shows `Legacy watch — keeps its old trigger until converted`, the old hook summary, **Convert in chat** quote action, and Drop. No automatic behavior change on upgrade.
4. **Chat report.** When a reply is found, the owning Fishball conversation receives one formatted bubble from the manager (`message_user`), including source/conversation/sender/excerpt and “Watch stopped — reply received” when applicable. Empty checks produce no bubble; this is why a Watch can look quiet on the card while its Recent checks show successful runs.

No new schedule/instruction/stop **input form** is added: the board is intentionally read-only for task editing (`dsh-fishball/docs/plugins/fishball-taskboard.md` §4), and duplicating field validation in the browser would create a second rule set. The chat/tool form remains the only writer. The mockup therefore shows the read-only detail panel, pause/resume/drop buttons, the quote-to-edit affordance and the chat reply state.

Mockup: [index.html](index.html) (fixture-only, no build/worker/board). It is clickable: scenario stepper (Active → Reply found → Paused → Legacy), card/details panel toggle, Pause/Resume simulation, source/status indicators, and a project-page/chat split. Screenshots in [screens/](screens/):
- [active-panel.png](screens/active-panel.png) — scheduling, instruction, stop condition, connected sources and silent recent checks.
- [reply-found.png](screens/reply-found.png) — one reply bubble in the owning chat and the self-paused/stopped card; no bubbles for earlier empty checks.
- [paused.png](screens/paused.png) — owner-paused state with Resume and no checks running.
- [legacy-convert.png](screens/legacy-convert.png) — legacy Watch conversion path (old hook explanation, Convert in chat, Drop).

Implementation scope/effort estimate (design only, no code on this branch): **9–14 engineer-days** — schema/migration + pure domain/compiler/tool validation ~2–3 days; Watch coordinator + DSH schedule integration + preset/tool root/notification binding ~4–6 days; owner UI status/detail/pause/resume ~2 days; fixture-based integration/host validation and migration tests ~1–3 days. Main uncertainty: proving MCP tool visibility/filtering and delivered-schedule metadata binding in the real DSH host (spike first), and building a vetted read-only allowlist for the actual Gmail/Slack/calendar connectors installed in the profile.

## 6. Test strategy (for implementation)

**Pure domain/unit (table-driven, boundary/equivalence):** Watch validation (missing/blank/over-limit fields, source empty, self/closed linked task, past stop date, prompt byte cap); cadence compiler (every allowed cadence × sample windows, start==end, end<start, non-aligned window, whole-hour rule, leap/DST zones, optional UNTIL); stop decision table (conditions present/absent, reply found/duplicate/none/error, task close before/after reply, deadline boundary, paused/dropped); fingerprint canonicalization and duplicate suppression; lifecycle transitions and reopen/resume refusals; legacy/v2 discrimination.
**Migration fixtures:** v1 board with unarmed watching task, bound legacy watching task, fired watch, poll/timer/time/taskDone hooks, saved hooks, dependencies, procedures, task sessions on/off; open/migrate leaves every byte of legacy semantics intact except version stamp, no schedule calls, no tasks rewritten unnecessarily; backup failure leaves board unavailable; downgrade/reopen of v1 data; conversion success/failure rollback; pruning/limits.
**Coordinator + Host integration (fake clock and scripted DSH schedule):** create/edit/pause/resume/delete call shapes with expectedUpdatedAt conflict; fresh target preset/cwd; schedule/changed + history reconciliation; pending notification/pause retries after crashes at each step; duplicate delivery/overlap; Host unavailable/restart; task close triggers pause; no notification on none/error; owner Stop holds report; report delivered once after release; orphan schedule marker reconciliation; concurrent edit conflicts.
**Fresh-session isolation/system (real DSH host, fixture MCP servers for Gmail/Slack/calendar, scripted model):** new session per occurrence with no chat/brief/prior-run content; prompt contains only instruction + note + stop context; tool root exposes selected read-only tools + `watch_finish` and denies write/send/delete/calendar-mutation/subagent/schedule/taskboard/message tools even when registered; source missing/unclassified fails; model can search across different subjects/locations and return found/none/duplicate/unavailable/malformed/no-call; binding rejects spoofed watch/run ids and second finish; per-run timeout/overlap policy.
**UI (design-system components and accessibility):** card/panel rendering for all lifecycle states and legacy; Pause/Resume/Drop/quote keyboard and focus behavior; no edit form; long instruction/note truncation/expansion; mobile/narrow panel; status updates from live board frame; chat bubble appears only on found new reply; screenshots are design artifacts, not product acceptance.
**Not run here:** no product tests, browser/lab acceptance, Host restart, merge or push were performed; the mockup is a static fixture and its screenshots are design evidence only.

## 7. Open questions for the owner

1. **Notification destination for a Project Watch.** Should a reply notification for a Watch in a non-Default Project appear in that Project conversation (proposed, matching where it was created and existing Project routing) or always in main Fishball chat?
2. **Failure visibility.** Should repeated failed checks stay only on the Watch card/detail (proposed; keeps chat “reply only”), or should Fishball post a one-time failure/needs-attention message after N consecutive failures?
3. **Window boundary.** For “every hour from 09:00 to 21:00”, should checks be 09:00–20:00 (proposed, window [09:00, 21:00) with the end exclusive) or should 21:00 be included? This decides what the time picker label means.
4. **Legacy watches on upgrade.** Proposed: existing watches keep their old trigger/session behavior until the owner converts them, and no Watch is auto-converted or auto-paused. Is that acceptable, or should all legacy watches pause at rollout and require conversion before running again?

*Design baseline inspected: `origin/staging` at `f9152680c`; installed DSH packages 0.3.0-rc.2 (`dsh-schedule`, `dsh-util-time`). No product code changed on this branch.*
