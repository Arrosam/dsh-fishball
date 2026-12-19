# fishball-core

**The Fishball coordinator for a dedicated DSH.** One long-lived Fishball manager session watches the DeepSeek Harness (DSH) instances you link to it and brings you only what needs you.

> **Do not install this on the DSH you work in.** fishball-core turns its whole DSH into Fishball: it switches off that DSH's other agent presets and its session-creating rows. For Fishball on your own DSH, install [`dsh-fishball-bundle`](../../../README.md) (catalog entry `dsh-fishball`) instead; it runs fishball-core for you in a private child DSH.

## What it does for you

- **Coordinates many DSHs from one place.** Link each DSH by its MCP endpoint; Fishball sees their sessions side by side, named after each DSH.
- **Asks you only when it must.** Managed sessions' permission requests, questions and plan reviews come to Fishball first. What it cannot settle within your words reaches you as question cards above the composer of Fishball's chat.
- **Keeps a Task Board.** Work and watching tasks in Projects, with the sessions attached to them.
- **Remembers how you like it.** A persona, reminders and private Skills.
- **Stays outside your files.** It reaches a managed DSH only through that DSH's public MCP endpoint (`dsh-agent-connector`), never through its files.

## Install (Standalone edition)

1. On a DSH profile set aside for Fishball, quit DSH, then run `dsh plugin --profile fishball add fishball-core` (replace `fishball` with that profile's name). It brings fishball-heartbeat, fishball-taskboard and fishball-consultant with it.
2. On each DSH you want managed, install `dsh-agent-connector` and create a token: **Plugins → Fishball connector → Access tokens → New token**. Copy the `dsht_...` value; it is shown once.
3. Back on the Fishball DSH, open **Plugins → fishball-core → Connections**, click **Add DSH**, enter that DSH's MCP URL (for example `http://127.0.0.1:<port>/api/agent/mcp`), paste the token and click **Save**.

Plain HTTP is accepted only on loopback addresses; a remote DSH needs HTTPS.

## Which package do I need?

| You want | Install |
| --- | --- |
| Fishball on the DSH you work in (most people) | [`dsh-fishball-bundle`](../../../README.md) only (catalog entry `dsh-fishball`) |
| Other agents or a phone to drive a DSH, without Fishball | [`dsh-agent-connector`](../../../dsh-connector/packages/dsh-connector/README.md) only (catalog entry `dsh-fishball#dsh-connector`) |
| Fishball in its own DSH that manages other DSHs (advanced) | **fishball-core** on the dedicated DSH, plus `dsh-agent-connector` on each managed DSH |

## Screenshots

![Screenshot: Fishball's chat with one report covering two linked DSHs, laptop-DSH and build-server-DSH](assets/screenshots/b1-coordinator-chat.png)
![Screenshot: Fishball's own question deck with a red high-risk approval card in front and the Task Board beside it](assets/screenshots/b2-question-deck.png)
![Screenshot: the Task Board with the shop-api release and docs Projects and a blocked task](assets/screenshots/b3-task-board.png)
![Screenshot: fishball-core's Connections settings with two connected DSH targets](assets/screenshots/b4-targets.png)
![Screenshot: Fishball confirming a recurring watch, a weekday 09:00 reminder and a persona note](assets/screenshots/b5-persona-reminders.png)

---

## Reference

The backend of the Fishball plugin set (`fishball-core`, `fishball-ui`), on the Fishball side. It turns a
DSH into Fishball: one long-lived manager session that reaches each DSH it manages only through that DSH's
`dsh-connector` MCP endpoint, as any agent does. It imports nothing from the DSH-side packages; its copy of
the connector's public MCP surface is its own (`contracts/constants.js`, `MCP` and `LINK`), checked
against the connector's published contract by its contract tests.

Version `1.3.1`. Requires DSH `>=0.3.0-rc.2 <0.3.1-0`. In hosted mode `dsh-instance` (the
[hosted instance component](../../../dsh-fishball-instance/README.md)) places it in Fishball's child, last, so its guard patch reaches every
row; in a standalone DSH you install it yourself, last (see the [Fishball installation guide](<../../README.md>)).
[fishball-ui](<ui/README.md>) is its own package in `./ui/`, shipped inside this package's tarball.

## What it does

### Rows (`cordis.patch.yml`)

- `fishball-core` (`fishball-core/main`, `src/main/`): the target list (`src/targets/`: one link,
  Connect, pairing, bridge façade and running-sessions list per DSH target), the interception service,
  the ask cards, status, the Fishball page's one live connection (`/api/fishball/page/events`, DESIGN
  §34), and the one manager session with its persona, reminders (`schedule_*`), `message_user` (its one
  way to speak to the user on the Fishball page, §32), `ask_user` (question cards) and private Skills. It provides `fishballInstance`
  (apiVersion 2) and `fishballStatus`.
- `fishball-core-session` (`src/session/route.js`): `GET|POST /api/fishball/session`, the manager
  session the Fishball page opens.
- `fishball-core-guards` (`src/guards/`): the one-time self-reorder to the end of `dsh.profile.bundles`.
- `preset-fishball`: core's agent preset. It includes `read`, `read_image` and DSH's
  `ask_user_question`, which the main session keeps (DESIGN §41.2 Q1). Its native root is
  `fishball-core/tool-registry`; a task session's composition mounts `fishball-core/task-tool-registry`
  instead, which also denies `ask_user_question` in declaration and execution. Main's root also denies
  local writes and command lines (`write`, `edit`, `apply_patch`, `str_replace_editor`, `bash`, `pwsh`,
  `terminal_*`); the task preset (`preset-fishball-task`) adds `write` and DSH's `bash` (`pwsh` on
  Windows) and each task Session alone runs in `workspace-write`, writing only under its own folder
  (plus DSH's temp areas), so a task can write and run its own external-state check (DESIGN §41.3
  A03). Both roots deny DSH's
  Host-wide `schedule_*` tools; main and each task manage only their own session's schedules with
  `own_schedule_*` (`src/schedule/`, DESIGN §41.3 F06). It uses DSH's `compaction-basic` with automatic compaction on and DSH's
  `/compact` command (2026-12-09); fishball-heartbeat's `compactNow` on cooling (DESIGN §30)
  runs beside them.
- Guard rows: the session-creating service rows (`schedule`, `open-in-app`, `terminal-controller`),
  `dsh-instance` (no nested hosted Fishball), `ui-cua` with `enabled: false` (no computer use, which DSH
  0.3.0-rc.4 turns on by default), every DSH-shipped agent preset (switched off, never
  deleted), and the read-only sandbox, `ask` approval and read-only permission preset. fishball-ui's UI
  guard rows (`ui-*`, `entry-customization`) and the hosted child's Preview Notice acknowledgement are
  here too, and apply whenever core does: fishball-ui ships inside this package and its row is inserted
  by the same patch. Switching the `fishball-ui` row off leaves those DSH UI pieces hidden (DESIGN §25).
  The owner may override any guard; core does not change it back.
- fishball-ui's rows (`./ui/`): `fishball-ui`, `fishball-page`, and one of two rows by mode (DESIGN
  §28). The child is instance-run while the instance's launch overlay inserts its row
  `dsh-instance-child`; only the main DSH installs plugins into it then. Standalone:
  `fishball-recommend-plugins`, the **Fishball Recommended** tab on DSH's Plugins page. Instance-run:
  `fishball-child-plugins`, which hides DSH's own install entries on the child's Plugins page with a
  style rule (Add plugin and its menu, the Discover tab, every Uninstall and Update) and shows "Plugins
  for this Fishball are installed from the main DSH: Plugins → Fishball tab." where Add plugin was.
  Nothing is refused on the Host; the rule reads DSH's markup and words, so a later DSH can bring a
  control back.
- The amenities' rows: `fishball-heartbeat`, `fishball-taskboard`, `fishball-consultant` and
  `preset-fishball-consultant`. Core depends on and bundles these packages (DSH makes only a
  profile's direct dependencies bundles, so core's patch inserts their rows); the ids are each
  member's own, so a member's saved settings carry over. Installing core installs and loads them; do
  not also install a member directly beside core. An older `fishball-amenities` must be removed first
  (in a hosted child `dsh-instance` withdraws it).

Core's rows are not `required`: a failure is that row's alone, and the DSH still boots.

By user decision, Fishball no longer shows a guard override banner or sends notices about guard
overrides or extra manager tools. The checker only reported effective state: it neither enforced
policy nor drove the one-time bundle reorder. The report and its subscriptions were removed. Declarative guards, owner
overrides, manager tool restrictions and the one-time bundle reorder are unchanged. Extensions should
no longer read `fishballInstance.ui.guards` or `fishballStatus.snapshot().guards`; those report-only
fields are no longer published.

### Settings page

Core's own page on DSH's Plugins page (`client.js` with `client.settings.js`, in the
`plugins.bundle.config` slot), the same in standalone and hosted mode:

- **DSH targets**: every DSH Fishball works with, one MCP endpoint of a connector each, for example
  `http://127.0.0.1:<port>/api/agent/mcp`. There is no count limit, and an endpoint already in the list
  is refused. Each target shows its name (the DSH's advertised `<name>-DSH`, with ` (2)`, ` (3)` … for
  a later equal name) and its state (connected, connecting, failed, not set). A name follows a rename at
  once. Per target: its URL, its own write-only token field, **Connect** / Cancel / Retry and
  **Remove**. Removing a target, or pointing it at another endpoint, asks first; its waiting cards are
  voided, its saved token is deleted and its history stays read-only. Nothing is sent to the DSH. In a
  hosted child the DSH it runs in comes first, with the URL the instance supplies; it cannot be removed
  or edited. Below the cards, a labelled **Add a DSH** block takes another DSH's connector MCP URL
  (Enter or **Add**) and says what comes next: that target's token and **Connect** on its new card. The
  global fields below sit under their own **Connection and identity** heading.
- **Client metadata URL** (`connect.clientMetadataUrl`): the https URL of the Client ID Metadata
  Document you host, one for every target. **Connect** needs it.
- **Fishball id** and **Name** (`identity.id`, `identity.name`). An unset id is generated and kept in
  core's own storage; the id is sent as `agent_id`.
- **Token** (per target): write-only. A pasted token, freshly generated on that target connector's
  settings page, is saved in DSH's credential store under that target alone and tried at its next
  connection; it replaces a saved credential only once the target accepts it.
- **Connect**: browser OAuth through the connector's approval page. A loopback target may be plain
  http; any other target must be https. From a browser on another machine, Fishball's page must be
  served over https (callback `/api/fishball/connect/callback`), else `web-callback-insecure`.
- **DSH default model** (provider, model, reasoning effort): Fishball has no model setting of its
  own; the manager session and open task sessions always follow this DSH's current default model
  (`agentDefaultModel`), synced on startup/restart and on every change. This card reads and edits
  DSH's own `agent-default-model` settings form, and Fishball follows the save through DSH's loader. The
  hosted instance's first-run onboarding wizard writes the same child-DSH default. The instance's
  model sync copies providers and model lists only and never sets the default; consultant, Watchdog
  and task-board model choices are independent.
- **Sidebar logo** (`brandStyle`): Fishball's fish or DeepSeek's whale in fishball-ui's sidebar brand
  row; absent or unknown reads as Fishball.
- **Wake delay (seconds)** (`wake.quietWindowSeconds`, default 10, whole numbers 0–2,147,483):
  a save applies to the next ordinary event, not to a pending deadline. Zero still waits for idle.
  Old class overrides and batch limits have no effect.
- **Notice journal** (`noticeJournal.keys`, default 10000, ≥ 1; `noticeJournal.slackPercent`, default 25,
  ≥ 1; `noticeJournal.maxMiB`, default 128, ≥ 1): how many delivered notices `notify-keys.jsonl` keeps
  to recognise a repeat, how far past that it may grow before one compaction trims it back, and the
  largest file start-up reads (a larger one is left untouched and logged; notices are refused until a
  restart reads a smaller file, the rest of core runs). DESIGN §20.

### Wake queue (DESIGN §29)

One durable queue serves the manager. Core derives each item's **origin** from the producer,
not the text, role or a caller-supplied class. There are three fixed behaviors:

- **Ordinary** connector events, board follow-ups, reminders and plugin wakes
  restart one shared delay. There is no count-based flush.
- **Immediate (0 s)** owner and other direct messages (including QQ), valid heartbeat ticks and
  nonempty deck closes end the delay. Later ordinary events join without postponing the handoff.
  Direct input takes eligible context into its own step; otherwise the driver waits for exclusive idle.
- **Context** such as settlement, retirement and non-waking notices neither starts nor resets the
  timer. It accompanies the next wake. Open-round answers and skips wait specifically for close.

Plugins call `fishballInstance.manager.enqueueWake({source, key, wake, summary, payloadRef?})` or pass
an array for one atomic write. Use your package ID as `source` and a stable occurrence key. The
`Promise<void>` confirms storage only. Retry the same occurrence unchanged after uncertain I/O;
conflicting reuse rejects with `wake-conflict`. Invalid, closed and unavailable inputs reject with
`wake-invalid`, `wake-closed` and `wake-unavailable` respectively. `manager.onTurnEnd(listener)` returns
an unsubscribe function. Legacy `manager.notify` results (`queued`, `held`, `duplicate`) are not delivery receipts.

A mixed input has non-owner source `{kind: 'fishball-wake', version: 1, items}`. Use
`decodeWakeSource` from `fishball-shared/wake-source` for ordered origins and content ranges,
including legacy history. Mail triage is removed (DESIGN §41.3): its producer is refused, and stored
mail records and journal rows are never delivered or imported.

### Programmatic tool calling

On DSH 0.3.0-rc.2, Fishball selects the PTC registry by default when a runtime is available. Only its manager session
changes: it keeps the restricted Fishball preset and calls its existing tools from `run_code`.
Other sessions keep their own registry. Fishball rejects requests to widen the program's sandbox.
Otherwise the manager uses the native registry.

To opt out, set `ptc: false` in the `fishball-core` row of the Fishball profile's
`cordis.patch.yml`, preserving any other `config` keys on that row. In a hosted child this is
`~/.dsh/fishball/runtime/dsh-home/profiles/fishball/cordis.patch.yml` with the default DSH home:

```yaml
- id: fishball-core
  config:
    ptc: false
```

Restart the Fishball host process after changing the setting; an open Agent does not switch
registries mid-turn. Keep the existing session and profile: DSH replays old direct calls and results
as history, and the new registry governs only future calls. Previously compacted context stays
compacted; no migration or extra compaction is needed. Fishball’s own `ask_user` returns as soon as
it files the card, so PTC programs do not wait for user input.

### Model tools

Every tool of a target is offered to the manager as `mcp__<target>__<tool>_<id>` (at most 64
characters), so two DSHs' `sessions_list` never collide. A tool's description names its target. A renamed
target's tools are renamed together; an old name is never reused for another target. Fishball's own
`ask_user`, `ask_user_withdraw`, `message_user`, reminder and private Skill tools are unprefixed and exist once.

### Fishball’s own question cards

For its own clarifications, Fishball calls
`ask_user({questions: [{id, question, header?, options?: [{label, description?}], multi_select?}]})`.
`multi_select: true` makes a question multi-choice: the card shows checkboxes and the answer's
`selected` lists every ticked label. A camelCase `multiSelect` is refused with a pointer to
`multi_select`; other unknown fields are dropped.
The tool persists one local card for the batch and returns `{cardId}` without waiting. These
cards are the question deck above the composer of Fishball's own chat (core's `asks` page-stream
topic). Only the Fishball owner can see and answer them. The answer is typed in DSH's own composer:
while a card is expanded, a send from the composer (an option click writes its label there) is that
question's answer and is posted at once, never sent as a chat message; Skip posts a skip. With no card
expanded every message is an ordinary message and answers nothing.
`ask_user_withdraw({cardId, questionIds?})` removes still-pending questions from one of these cards
at once (omitted `questionIds`: all pending); it reports which were withdrawn, already answered,
skipped or unknown, and nothing is ever delivered for a withdrawn question.
A task Session gets the same two tools behind its own `taskId` (DESIGN §41, C01): its card names that
Session and task, is listed for the owner while the Session stays bound to the task, and only its issuer
can withdraw it.

The asks stream and the page's asks topic share one frame:
`{managerSessionId, deckId, queuedCount, cards, rows?}`. Both IDs are nullable strings; refresh before
posting if either is missing. The count covers only replies held in this round, including skips;
optional contributed rows are not questions. Send `{sessionId, deckId, submissionId, cards, attachments?}`
to `POST /api/fishball/asks/answer`, echoing each card's version. Retry an uncertain result with the
identical body. Success (`{ok: true, queued: true, closed}`) means stored, not admitted.

Answers and permitted skips remain private to the round, with no timeout, even during chat.
Completing the last question closes it atomically. Dismissing early (outside click or unconsumed
Escape) posts `{sessionId, deckId}` to `POST /api/fishball/asks/deck-close`. Only a nonempty round
wakes Fishball, once; unanswered questions stay open. Reloading does not close the round. Released
replies travel together in the next eligible input. Only verified admission can grant a one-use
approval or apply a provider's answer. Refused replies return for correction. Nothing goes directly
to a connector.

### Managed sessions' questions, plan reviews and permission requests

They stay with Fishball (the user, 2026-11-30: only Fishball asks the user). Nothing of them is
shown to the user here: no panel row, no Allow once / Reject card, no notice, and no hand-off at
turn end. The connector events that carry them (and every other connector event) reach Fishball's
context only; fishball-page hides their rows from the chat. Fishball answers a question with
`question_answer` and a permission request with `approval_answer` (`allow`, `grant` or
`reject`; there is no `escalate`) when the user's own words cover it; otherwise it asks the user
with its own `ask_user` card, in the user's language and its own words, and answers from the
reply. A request stays open until someone answers. The session's own card or prompt in the main
DSH is DSH's own UI: a question's card opens there as DSH always does, and the first answer wins;
a permission prompt shows there only when the session leaves management or the connector stops.

**High-risk approvals.** Core's setting `approvals.highRiskNeedsUser` (on by default; "High-risk
approvals need your answer" on core's settings page) refuses Fishball's `approval_answer` with
`allow` and risk `high` unless it cites, as `userApproval: {cardId, questionId}`, a question of
Fishball's own `ask_user` card that the user answered by picking the option marked `approve: true`,
on a question naming that very request (`request: {sessionId, requestId}`). One such answer
approves that one request, once; the card shows the approving option with a shield and a hint. Off: Fishball decides high-risk requests itself. The
connector has no high-risk switch of its own; grants stay low risk only. Requests with incomplete
or truncated arguments never reach Fishball: the connector always rejects them.

**Reminder.** After a work turn, core checks connected targets for undecided questions, plan reviews
and permission requests. It omits new arrivals and requests already covered by a pending card. If
anything remains, it enqueues one ordinary reminder keyed by manager session and turn-end sequence.
Stop suppresses it. A reminder, heartbeat or board notice alone cannot start a reminder loop.

While a Fishball page holds the page stream, core re-reads each connected target's running managed
sessions every 15 s for the sidebar (DESIGN §35); with no page open it sends no such call.

### Without the other plugins

Core runs normally without `fishball-ui` (no page, no strip) and reports nothing about it. Core's
status's set check has no member (its one member, fishball-board, was removed on 2026-11-30), so it
always reports the set `ok`. Core's code and fishball-ui name the amenities nowhere: core only depends on and bundles
`fishball-heartbeat`, `fishball-taskboard` and `fishball-consultant` and its patch inserts their rows;
they bind to `fishballInstance` themselves, and none of them imports core. The former `fishball-mail-triage`
pilot was removed without replacement (design §41.3, F08).

### Known limits

- Reminders: creates and growing updates may fill 90% of the 4 MiB store, and the rest is kept for
  delivery. Roughly 10k+ tiny recurring reminders (their delivery receipts), or thousands falling due at
  once, can still use up that reserve; the failed delivery is then logged, and the reminder stays due
  and is retried until space frees up.

## Structure

| path | what |
|---|---|
| `package.json`, `cordis.patch.yml` | the manifest (exports `./client`, `./link`, `./contracts`, `./main`, `./session-route`; depends on and bundles the three amenities) and the bundle patch: guard rows, `preset-fishball`, core's and fishball-ui's rows, the amenities' rows |
| `client.js`, `client.settings.js` | core's own settings page (browser half; the chunk holds the page) |
| `contracts/` | K3/K3a declarations (`*.d.ts`, not shipped) and `constants.js`, their runtime values and core's copy of the connector's MCP surface ([README](<contracts/README.md>)) |
| `src/main/` | the main row: composes every module, its settings `Config`, the generated identity, service followers |
| `src/targets/` | the target collection: records and tool bindings, one runtime per target epoch, names, keys, routes `/api/fishball/targets/*`, running sessions |
| `src/link/` | the MCP link to one connector, the target URL rule, status, saved credentials, Connect (OAuth client, web callback) |
| `src/identity/` | `identity.id` / `identity.name` rules, pairing and its records |
| `src/events/` | interception, the acceptance ledger and the connector wake source |
| `src/wake-queue/` | durable queue, migration, source adapters, composite messages and the sole automatic driver |
| `src/asks/` | the ask cards: `ask_user` per target, the card store, `/api/fishball/asks/*` |
| `src/bridge/` | the façade that offers a target's tools to the model (names, gates, `attachment_read` as an image) |
| `src/manager/` | the manager session, `fishballInstance.manager`, persona registration, reminders, `message_user`, private Skills |
| `src/status/` | the status snapshot, the per-target strip line, the set check, the once-per-start notices |
| `src/guards/` | the guard row: what the patch intends, the check, the standalone self-reorder |
| `src/page/stream.js` | the Fishball page's one SSE connection and its topic registry |
| `src/session/route.js` | `/api/fishball/session` |
| `src/settings/` | the settings page's Node half (names) |
| `src/persona.js`, `src/tool-output.js` | Fishball's persona text; how core's tools render a JSON result |
| `assets/` | the plugin icon |
| `ui/` | the [fishball-ui](<ui/README.md>) package (its own manifest and tests) |
| `tests/` | core's own tests (not shipped) |

## Testing

From the monorepo root ([Testing](<../../../TESTING.md>)):

```bash
npm test -w fishball-core                               # every entry file, current DSH
npm run test:changed                                    # every package your changes touch
node scripts/test.mjs fishball-core --file=link         # one entry file
node scripts/test.mjs fishball-core -- --test-name-pattern=MULTI-1-FIX
node scripts/test.mjs fishball-core --against=<git-ref> # today's tests on core's code at <ref>
```

Entry files (the [test index](<tests/README.md>) has the case-id prefixes and counts):

| entry | what it covers |
|---|---|
| `asks.test.mjs` | ask cards: `ask_user` per target, the card store, answers, routes, failed writes |
| `bridge.test.mjs` | the façade: offered tools and names, call gates, attention, `attachment_read` |
| `child-plugins.test.mjs` | which of the two mode rows core's patch turns on (DESIGN §28) |
| `contracts.test.mjs` | `contracts/` against the connector's published K1/K2 and DSH's grammars |
| `events.test.mjs` | interception, ledger, connector wake intake and recovery |
| `icons.test.mjs` | the package icons of core (the family reference) and the amenities it bundles |
| `identity.test.mjs` | identity and pairing against a fake connector |
| `link-save.test.mjs` | saved credentials and Connect against DSH's real credential store |
| `link.test.mjs` | the MCP link: target rule, status, drop and return, client-import failures |
| `manager.test.mjs` | the manager session: reminders, singleton, identity, model, review fixes, persona |
| `members.test.mjs` | the bundled amenities: manifests, patches, DSH's bundle inspection, pack listing, members' shipped imports |
| `message-user.test.mjs` | `message_user` and the persona's rules for it |
| `package.test.mjs` | core's manifest, patch and shipped source (static) |
| `persona.test.mjs` | the persona's bold-punctuation rule against DSH's own chat markdown parser |
| `settings.test.mjs` | core's settings page in a scripted DSH page |
| `skills.test.mjs` | private Skills tools and store |
| `start-panels.test.mjs` | Fishball Start entries and the workspace-files guards against real DSH |
| `status.test.mjs` | the status snapshot, strip line, set check and notices |
| `wire.test.mjs` | the main row in a booted standalone DSH, multiple targets, lifecycle, running sessions |

Rows that need fishball-ui (or another package) beside core are not here: each area README lists them
under its integration rows, and the integration packages run them before a release only (`npm run test:release`; never during
development)
([`integration-page-stream`](<../integration-page-stream/>): core's page stream with fishball-ui and
fishball-taskboard; [`integration-release`](<../integration-release/>): package boundaries and the
release folder). Rules and runner: [docs/testing/README.md](<../../docs/testing/README.md>).
