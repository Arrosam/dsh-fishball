# Watch contract slice (`split/WATCH-CONTRACT`)

**Status:** shared contracts, stubs, fixtures and registration hooks only; no product behavior. Based on
`split/WATCH-SPIKE` at `b7b811eda` (which contains the approved design and host-spike proof).

This slice lets slices A (coordinator/service), B (preset/tools/Host port) and C (UI/owner routes) work in
separate new files after branching from staging once this contract is merged. The design remains
[README.md](README.md), with the spike corrections recorded there and in [HOST-SPIKE.md](HOST-SPIKE.md).

## 1. Shared contract modules

All live in `amenities/taskboard/src/watch/` and are re-exported by `fishball-taskboard/watch`
(`src/watch/contract.js`):

| Module | Contract |
|---|---|
| `constants.js` | `WATCH_DOMAIN` (domain `fishball_task_scopes_v4`, schema/domain version `2`, compatible `[1]`, legacy marker `model:'legacy'`, scheduled `model:'scheduled'`), `WATCH_PRESET='fishball-watch'`, `WATCH_TOOL` (existing taskboard names + `taskboard_watch_pause`, `taskboard_watch_resume`, `taskboard_watch_convert`, `watch_finish`), `WATCH_HOST_PORT` (`fishballWatch` service; `finish`/`inspect`/`reconcile`), `WATCH_SERVICE_SURFACE`, `WATCH_PLUGIN`, `WATCH_ROUTE`, `WATCH_CADENCES`, `WATCH_LIMITS`, `WATCH_LIFECYCLE`, `WATCH_OUTCOME`, source kinds/health/ref pattern, `WATCH_PROFILE_SOURCES` (only `gmail-imap` connected; Slack/calendar absent), `WATCH_SOURCE_POLICY`. |
| `contracts.js` | JSDoc typedefs for `WatchV2Record`, run/reply/pending/lifecycle, finish request/ack/refusal, and `WATCH_SERVICE_PORT` method signatures/doc comments for `finish`/`inspect`/`reconcile`. |
| `schemas.js` | JSON Schema 2020-12 for `WATCH_V2_INPUT_SCHEMA` (model input only; coordinator-owned fields forbidden) and `WATCH_FINISH_RESULT_SCHEMA` (`found` requires reply AND complete selected-source `coverage`; `none` requires coverage; `unavailable`). Semantic checks (start<end, cadence-window alignment, no past stop date, at least one future occurrence, source membership/coverage) remain domain validation in A/B. `finish-validation.js` is the one shared finish-result validator for the preset tool and coordinator. |
| `identity.js` | `canonicalOccurrenceAt`, `watchRunIdentity` (run identity key = `scheduleId` + canonical `occurrenceAt` ISO, key is JSON tuple), `watchPromptMarker`/`parseWatchPromptMarker` (first-line `[fishball-watch] watch_id=w_…`), `matchesWatchReceipt` (`targetSessionId`, `messageId`, canonical `scheduledAt`). |
| `finish-contract.js` | `WATCH_FINISH_CONTRACT` (ignored model id arguments, schedule source, receipt fields, bounded retry) and `WATCH_FINISH_REFUSAL` (`receipt-pending`, `unknown-watch`, `paused`, `stopped`, `duplicate`, `invalid`, `source-not-selected`, `coverage-incomplete`). |
| `schedule-message.js` | Version 1 parser for host text-line schedule messages (`source.kind='schedule'`): `WATCH_SCHEDULE_MESSAGE`, `parseScheduleMessageText`, `parseScheduleMessageEvent`, `readScheduleMessage` (requires exactly one schedule-sourced `user/message`, ignores runtime-context). `WatchContractError` codes are stable. |
| `fixtures.js` | `WATCH_SCHEDULE_MESSAGE_FIXTURES`: valid host text/event from `spike/evidence.json`, runtime-context event, and invalid text strings (batch, missing occurrence, malformed id, invalid occurrence, duplicate, extra line). |
| `read-model.js` | UI summary/detail shape constants `WATCH_STATUS_CHIP`, `WATCH_CHECK_OUTCOME`, `WATCH_RECENT_CHECKS_LIMIT=20`, `WATCH_READ_MODEL_SHAPE`, plus JSDoc `WatchSummaryView`/`WatchDetailView` (status chip, cadence/window/timezone/next check, last check with `state`, safe `pending` notification/pause intent summary, instructions/note, stop rules, live source health, legacy info, bounded recent checks). |
| `errors.js` | `WatchContractError` and parser/identity error codes. |

### Delivered schedule message format (version 1)

DSH 0.3.0-rc.2 renders these lines in one `user/message` text block with `source: {kind:'schedule'}`:

```text
[SCHEDULE REMINDER]
This is a scheduled message from the user
schedule_id_json: "schedule-…"
occurrence_at: 2026-12-19T12:51:54.000Z
reminder_prompt_json: "<stored prompt>"
```

There are no structured metadata properties on the message. The parser accepts CRLF and one trailing
newline, rejects batch framing/extra/missing/reordered lines and malformed fields, and joins text blocks
with newlines. `readScheduleMessage(events)` enforces exactly one schedule-sourced `user/message`; a fresh
session also has a `runtime-context` user message with `source.kind='runtime-context'`.

### `watch_finish` identity rule

1. Ignore every watch/run/session/occurrence id in model arguments (`WATCH_FINISH_CONTRACT.ignoredArgumentKeys`).
2. Read `exec.agent.session.snapshotEvents()`; call `readScheduleMessage(events)` to obtain
   `scheduleId`, canonical `occurrenceAt`, `messageId` (from `event.data.id`) and prompt. The tool's
   session id is `exec.agent.session.id` (same as `exec.agent.id`).
3. Match a `schedule.history` receipt with `targetSessionId === sessionId`,
   `messageId === messageId`, and canonical `scheduledAt === occurrenceAt` (`matchesWatchReceipt`).
   The host enqueues the schedule message before its receipt flush commits, so wait/retry boundedly
   (respecting `exec.signal`) and return retryable `receipt-pending` until the receipt exists.
4. Reject missing/unknown/paused/stopped/closed Watch state, ambiguous/missing schedule message, no matching
   receipt, duplicate finish for the same run identity, malformed result, reply source outside selected
   sources, `found`/`none` coverage that omits a selected source, or selected source missing/unclassified
   (fail closed; an unhealthy selected source is recorded as an `error/source_unavailable` run by the
   coordinator). `unavailable` is an error run, never silence; malformed/no call is reconciled as error.
5. Coordinator/port validate selected-source membership and coverage through the shared validator.
   The finish tool captures host-side provider ids plus sender/subject/date/conversation metadata from
   recorded MCP `tool/result` events; aliases of one provider message collapse to one preferred stable
   id (message_id > email_id > thread_id). A conversation-scoped thread_id only aliases a record
   whose metadata proves the same message and never merges separately identified messages or folds
   distinct per-message ids. The host computes the fingerprint from that trusted id
   only, refusing a claimed id whose record metadata does not corroborate the reported reply fields,
   and using a unique metadata-matched record (or the frozen fallback when no provider id exists) for
   omitted ids; comparison normalizes subject prefixes (Subject:/Re:/Fwd:) and sender address/display
   variants, and a genuine metadata mismatch is refused with a safe hint naming the mismatched field.
   Only explicitly keyed evidence claims parse as provider ids; ordinary email display
   strings are not claims. Model wording is never a credential. A full bounded pending-notification
   queue refuses a new found finish retryably (`pending-full`) instead of dropping the oldest
   (duplicate/overlap checks take precedence); Host catalog/view/edit/delete awaits are bounded and
   cancellable. Closed-task pending notification cancellation does not depend on catalog access, and
   conversion retry reactivates or refuses an inactive adopted Host schedule.

### Host watch service port

`ctx.provide('fishballWatch', port)` at Host scope implements `WATCH_SERVICE_PORT`:

- `finish(request: WatchFinishRequest): Promise<WatchFinishAck | WatchRefusal>` — verify receipt
  (bounded wait/retry), bind schedule -> Watch, reject unknown/paused/stopped/duplicate/invalid,
  commit run, enqueue deduplicated notification/pause intents.
- `inspect(query: WatchInspectQuery): Promise<{ok:true, detail: WatchDetailView | null} | WatchRefusal>` —
  read-only summary/detail.
- `reconcile(request?: WatchReconcileRequest): Promise<{ok:true, checked:number} | WatchRefusal>` —
  re-read Host catalog/view/history and pending intents; bind by prompt marker; record receipts;
  detect ended/lost/overlap; retry pending notification/pause; evaluate stop rules.

## 2. Fixed decisions encoded

- **Preset precheck:** coordinator calls `agentPresets.resolve('fishball-watch')` before creating the
  board intent/Host schedule; DSH accepts an unknown nonempty preset id at create and fails at delivery.
- **Silent actor:** all coordinator `ctx.schedule.create/edit/delete` calls omit `actorSessionId`; manager
  Sessions are not added to `involvedSessionIds` and receive no `[SCHEDULE CHANGE]` notices.
- **Prompt marker:** every compiled prompt starts with `[fishball-watch] watch_id=w_…`; only the first
  line is authoritative for catalog reconciliation. Schedule id binding is by marker until
  `hostSchedule.scheduleId` commits.
- **Sources:** preset root is one static union of vetted read-only MCP tools + `watch_finish` per preset
  revision; prompt selects the Watch's sources; `watch_finish` and coordinator validate reply source and
  coverage are within selected sources; live source health resolves connected MCP servers and registered
  public tool definitions/schema digests at runtime (Gmail account argument and 1.17.0 input schemas are
  pinned at the root), and missing/unclassified/schema-drifted selected sources fail closed. Current
  profile only has `gmail-imap`; Slack and calendar sources are unavailable. The Watch preset also
  filters its scoped system-prompt assembly so global and `mcp:*` server-instruction sections never
  enter a Watch Session.
- **Delivery metadata:** host-rendered text lines in `source.kind='schedule'` user/message, not structured
  metadata; runtime-context snapshot message is standard and accepted (no chat/prior-run history).
  Pending reports are a bounded FIFO queue of immutable event snapshots retried under one `reportId`;
  queued Watch reports are durable project-level records that survive task close/drop/move.
- **Versioning:** stored Watch `schema: 2`, board domain version `2` with compatible `[1]`, legacy marker is
  read-model `model:'legacy'`; legacy arm never accepted as v2 and no auto-conversion.

## 3. Registration hooks and file ownership

Hook points already wired in this slice (safe no-ops, existing behavior unchanged):

- `amenities/taskboard/index.js` imports and calls:
  - `migrateWatchBoard(...)` from `src/watch/coordinator-hook.js` inside the board-open try block after
    `migrateBoard`, before `ready = true` (slice A).
  - `attachWatchCoordinator(...)` from `src/watch/coordinator-hook.js` per core binding after
    `bound = service`; returned optional object may provide `dispose()`, `onManagerSetup`, `onProjectSetup`,
    `onTaskSetup` (slice A).
  - `registerWatchRoutes(ctx, {service, models, onBoard})` from new `src/watch-routes.js` beside
    `registerRoutes` (slice C; returns disposer, currently no-op).
  - `provideWatchHost(ctx, {service, store, now, logger})` from `src/watch/host-port.js` once per row
    apply (slice B; currently no-op).
- `dsh-fishball/packages/core/cordis.patch.yml` has a comment hook where slice B inserts the
  `preset-fishball-watch` row (`id: fishball-watch`, order 920, plugins
  `fishball-taskboard/watch-tool-root` and `fishball-taskboard/watch-finish`). No preset is active yet.
- `amenities/taskboard/package.json` already exports `./watch`, `./watch-tool-root`, `./watch-finish`;
  `src/` is already in `files`. Plugin files are safe no-op stubs (`tool-root.js`, `finish-plugin.js`).

### Ownership map

| Owner | Owns |
|---|---|
| **Shared/contract (landed here)** | `src/watch/{constants,contracts,schemas,identity,finish-contract,schedule-message,fixtures,read-model,errors,contract}.js`, `docs/design/watch-redesign/CONTRACT.md`, design README correction, index hook wiring, core patch comment hook, package subpath exports. Consume these; coordinate before changing shared contract semantics. |
| **Slice A — coordinator/service/migration** | `src/watch/coordinator-hook.js` (fill stub) and new modules such as `src/watch/{service,migration,cadence,coordinator,stop,dedupe,notification,read-model-builder,watch-tools}.js`; board schema/store domain bump and v1→v2 backup migration (`src/store.js`, `src/constants/persistence.js`, `src/migration.js`, `src/model.js`, board task validation); coordinator on bound service `service.watch` (`finish`/`inspect`/`reconcile` per `WATCH_SERVICE_PORT`) and owner methods `service.watchPause`/`watchResume`/`watchConvert` (`WATCH_SERVICE_SURFACE`); taskboard tool implementations/prompt; read-model builder/view fields per `read-model.js` (`src/service.js`, `src/view.js`, `src/board.js`, `src/watches.js`, `src/tools.js`, `src/task-entries.js`, `src/project-entries.js`, `src/prompt.js` as needed); legacy compatibility, stop/dedupe/notification, scheduler reconciliation hooks from attach. Does not edit B/C-owned files. |
| **Slice B — preset/tool root/watch_finish/Host port/sources** | `src/watch/tool-root.js` (replace stub), `src/watch/finish-plugin.js` (replace stub), `src/watch/host-port.js` (replace stub, `ctx.provide('fishballWatch', port)`), new source manifests/MCP name inspection modules under `src/watch/sources/` (or similar), core patch `preset-fishball-watch` row in `dsh-fishball/packages/core/cordis.patch.yml`; `finish-plugin.js` uses contract parser/identity/schemas, ignores model ids, calls Host port `finish`; `host-port.js` verifies bounded receipt match via `ctx.schedule.history` and delegates board validation/commit to A's `service.watch`, `service.watchPause` etc. May adjust package.json only for new subpath exports. |
| **Slice C — UI + owner routes** | `src/watch-routes.js` (replace stub; POST `WATCH_ROUTE.pause` and `.resume`, call A's `service.watchPause`/`watchResume`, same JSON/refusal envelope), browser UI (`client.js`, `client.cards.js`, new `client.watch*.js` and style/resources/locale additions as needed) rendering `WATCH_READ_MODEL_SHAPE`/`WatchSummaryView`/`WatchDetailView` (status chip, cadence/window/next, last check, instructions, stop rules, source health, bounded recent checks, legacy/convert/quote/pause/resume/drop). No field editor. Does not edit index.js/routes.js or A/B files. |

## 4. Branching for slices A/B/C

After this contract is merged into staging, cut each slice from the **latest `staging` that contains the
`split/WATCH-CONTRACT` merge commit** (e.g. `git fetch`/`git switch -c split/WATCH-A origin/staging` or
local `staging` if it contains this contract). Verify the contract files and hook wiring are present before
starting; do not branch from the older `split/WATCH-SPIKE`/`split/WATCH-DESIGN` tips or from a stale local
staging. If parallel work must start before the merge, base all three slices on the same contract commit
(the commit on `split/WATCH-CONTRACT`) only as a temporary base, and rebase onto staging after the
contract merge; never merge overlapping slice branches into staging without integrating the shared contract
first.

## 5. Risks and follow-ups

- Text-line parsing is coupled to DSH 0.3.0-rc.2's host renderer (format version 1); future host changes
  must update this contract and fail closed on unknown formats. There is no structured metadata fallback.
- Per-Watch selected-source enforcement is prompt-level plus finish/coordinator validation, not tool-root
  hiding: the shared preset root still lists other vetted read-only tools. Missing/unclassified manifests
  must fail closed; actual `gmail-imap` tool names were not probed (no credentials/network in spike), so B
  must author manifests against the live profile in an isolated environment.
- Receipt commit races after `agent.followup`: bounded wait/retry returns `receipt-pending`; no unbounded
  polling. Coordinator must reconcile interrupted runs from history/pending intents without replaying chat
  or duplicating notifications.
- `actorSessionId` must stay omitted for all coordinator schedule calls to avoid manager `[SCHEDULE CHANGE]`
  notices; schedule/changed listeners must re-read catalog/view/history because events are payload-less.
- Domain v2 migration/backup, legacy compatibility, read-model population and all runtime behavior remain
  for slices A/B/C; this branch only defines contracts and no-op hooks. Existing tests plus the new
  contract tests in `amenities/taskboard/tests/watch-contract.test.mjs` are run for `fishball-taskboard`.
