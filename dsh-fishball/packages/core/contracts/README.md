# `contracts`: the K3 freeze of fishball-core's services

Types plus one data-only `constants.js` (K3 amendment 2026-11-14): the `.d.ts` files declare the
contracts, and `constants.js` holds their runtime values, defined once there; core's code and the
tests import them from it. It holds frozen data and pure template formatters only: no import, no
other call, no behaviour. Sources:
[v3-design.md](<../../../docs/planning/v3-design.md>) §5a.2, §6.4; requirements 1.21, 1.24,
R-INT-01…09, R-HOST-11, R-FB-02/09/11/12/13; spikes V3-S2 `a499141`, V3-S3 `b4dca86`, V3-S6
`86800d2` and `7c2230e`. Changing a name here is a K3 amendment. Values marked PROPOSED in the
`.d.ts` files are **product choices**: frozen as they stand (decided 3 = A), and the user may still
change any of them. Nothing imports
dsh-instance.

The `.d.ts` files need `@deepseek-ai/cordis` (a DSH peer) for the `Context` members.
Services are looked up at runtime (`ctx.get`); a trailing `?` in
`inject` is not optional injection in Cordis.

| Contract | Declared in | Built by |
| --- | --- | --- |
| `fishballInstance.events.intercept` with `ctl.accept()`, `ctl.commit(send)`, `ctl.release` | [events.d.ts](<events.d.ts>) | F-INTERCEPT |
| The ask card's fields | [ask-card.d.ts](<ask-card.d.ts>) | F-ASKCARD |
| One-time guard bundle reorder outcome | [guards.d.ts](<guards.d.ts>) | F-GUARDS |
| The runtime values of the above (and core's link backoff) | [constants.js](<constants.js>) | the constants migration (2026-11-14) |
| K3a: the link status and the hosted import's published names | [link.d.ts](<link.d.ts>) | F-LINK-SAVE (core), I-HOST (instance, its own copy of the names) |
| K3a: Connect and the Fishball-side OAuth client | [connect.d.ts](<connect.d.ts>) | `src/link/oauth-client.js`, F-LINK-SAVE |
| K3a: the fishball-ui seam `fishballInstance.ui` | [ui.d.ts](<ui.d.ts>) | F-UI, F-WIRE |
| K3a: core's own copy of the connector's MCP surface (`MCP`), which replaced `vendor/` | [constants.js](<constants.js>) | F-OWN-SCHEMA (done) |

## Values (`constants.js`)

`DECIDED Dn` / `#n` is a row of [the decisions table](<../../../../dsh-connector/packages/dsh-connector/mcp-schema/README.md#user-decisions>).
The target states and codes and the `disconnected` answer were K1's (DECIDED D7); since K3a
(requirements 1.39) core holds its own copy in `LINK`, and the connector keeps `TARGET_STATE`,
`TARGET_CODE` and `LINK_REFUSAL` for the DSH side. Since F-OWN-SCHEMA, core's code reads only these copies:
`vendor/` and its generator are gone, and `src/link/schema.js` derives the id, name, event-type and
issuer rules from `MCP`.

| Constant | Value | Status |
| --- | --- | --- |
| `INTERCEPT.defaultPriority` | 0 | DECIDED D3 |
| `INTERCEPT.fenced` | `fenced` (`CommitResult`) | K3 spelling |
| `LEDGER` | storage domain `fishball_core_events`, table `acceptance`, version 1; `finishedRetentionMs` 30 days | retention DECIDED D2 |
| `STATE`, `REASON`, `MESSAGE` | the ledger's record states, its log reasons, and the message id prefix `fbe_` | F-INTERCEPT's, per decisions 1.B, 3.A and 4.A (2026-11-14) |
| `PRESENT_RETRY` | 3 attempts; wait 1000 ms × 2^(n−1) after failed attempt n | DECIDED D1 |
| `TEXT.blockType` | `text` (the notice's content block) | DSH content-block type |
| `TEXT.presentGivenUp` | "Fishball notice: event <id> (<type>) could not be shown to you and was given up." | DECIDED D6 |
| `LINK_BACKOFF` | 1 s × 2^n, at most 60 s; a connected link resets n | DECIDED D4 |
| `GUARDS` | bundle and row names, record location, outcomes and diagnostics for the one-time bundle reorder | spellings as `guards.d.ts`; owner DECIDED D7 |

## K3a (requirements 1.39–1.41)

The two sides share no package, so this gate freezes what core needs from the DSH side as DSH
state under published names and as core's own copy of the MCP surface. K3a's earlier
`importToken` / `hasCredential` and every Watchdog seam are withdrawn (1.37, 1.39).

- **Hosted import** (`HOSTED_IMPORT`, `link.d.ts`): the instance's child-side row writes the token
  to the credential reference `DSH_AGENT_TOKEN` and the target URL to the child setting
  `dsh-instance-child.targetUrl`. DSH's reference grammar (`^[A-Za-z_][A-Za-z0-9_]*$`, both SDKs)
  refuses the user's `dsh-agent-token`, and core's guard disables the row `dsh-instance`, so both
  are spelled as the user chose on 2026-11-16. Core saves the accepted token in the record
  `fishball-core/hosted-agent` and unsets the reference; "the child holds a credential" is
  `describe(ref).configured || describeRecord(key).configured`, answered by DSH alone.
- **Reader order, as amended by Q-LS1 = A (the user, 2026-11-16).** `link.d.ts` still reads "1. a
  saved copy for the target origin wins". The user chose otherwise: a new value in the reference is
  tried **before** the saved copy and replaces it only once the target accepts it; a refused new
  value is not sent again until the reference changes or core restarts, and core goes back to the
  saved copy. The code follows Q-LS1 (`src/link/credentials.js`: "1. a value in the reference,
  unless the target refused that same value while a saved credential exists … 2. the saved token
  copy for the origin; 3. the saved Connect grant"). The `link.d.ts` comment is code and is fixed
  outside the DOCS task; design §5.4 records the rule.
- **Connect** (`CONNECT`, `connect.d.ts`): the S7c token manager's states and `begin` outcomes,
  `connect.clientMetadataUrl` (required, no default), the `needs-configuration` codes (PROPOSED),
  the loopback `/callback` and the web callback path (PROPOSED). Core passes `identity.id` as
  `agent_id`.
- **MCP surface** (`MCP`, `LINK`): core's own values; `packages/core/tests/contracts/` (the k3a and own-schema cases) compares `MCP` with the
  connector's published `tools/list` and OAuth metadata, so a K1 change shows as a failing row.
  F-OWN-SCHEMA repointed core's code to these values and deleted `vendor/` and its generator.
- **fishball-ui** (`UI_SEAM`, in `fishball-shared/ui-seam` since F-UI; `ui.d.ts`): fishball-ui reads
  `fishballInstance.ui` with `ctx.get` and draws through core's routes. It ships inside core's
  tarball with no patch of its own, so it never runs without core (its `./core-missing` row is
  dormant); core reports nothing when fishball-ui's row is off.

## F-WIRE amendment (K3/K3a, 2026-11-16)

Additions only; no frozen name or value changes meaning:
- **`FISHBALL_MODEL`** (`constants.js`, retired by FOLLOWMODEL): Fishball's own model setting is no
  longer read or written. Fishball always follows its hosting DSH's current default model
  (`agentDefaultModel`, row `agent-default-model`); core's settings card edits that DSH default
  through DSH's own settings form for `agent-default-model`. The name stays exported so existing imports resolve.
- **`ui.connect.begin()`** stays K3a's: no argument, the loopback callback (MULTI-0: now `ui.targets.begin(targetId)`, same rule). Core's own Connect route
  picks the web callback (Q-A3 B, `CONNECT.callback.webPath`) through a module-symbol member of the
  same object that no other plugin holds, so no plugin can choose a redirect URI.
- **`fishballInstance`** is provided by core's main row `fishball-core` (`src/main/`), beside
  `fishballStatus` (F-STATUS), in a standalone DSH and a hosted child alike.

## MULTI-0 amendment (K3/K3a, 2026-11-18): multiple DSH targets

Source: [PLAN-MULTI](<../../../docs/planning/v3-multi-dsh.md>) §3–§7 (D01–D11, Q01–Q12). Types in
[targets.d.ts](<targets.d.ts>); core's values `TARGETS` and `MCP.identity` / `MCP.serverIdentity`
([constants.js](<constants.js>)); fishball-ui's values `SEAM_TARGETS` (`fishball-shared/ui-seam`).

| Point | Frozen as |
| --- | --- |
| Target record | `TargetRecord {id, kind, url, endpointEpoch, order, serverName, duplicateSuffix}`; storage `fishball_core_targets/targets` v1, tool bindings and their tombstones `fishball_core_targets/tool_bindings` v1 (domain and table names in DSH storage's `UNIT_NAME_RE` `^[a-z][a-z0-9_]*$`, both SDKs); no token value; no count cap (Q12) |
| Ids | target `t-` + 16 base32 letters, epoch `e-` + 16; reserved parent id `parent`; a new epoch on every canonical-endpoint change |
| List / status API | `fishballInstance.ui.targets` (`FishballTargets`): `list()` → `TargetsSnapshot {version: 1, targets: TargetView[]}`, `onChange`, `add`, `remove`, `setUrl`, `begin`, `cancel`, `retry`, `choose`, each by `targetId`. K3a's scalar `ui.link`, `ui.connect`, `ui.pairing` are withdrawn. Core's status snapshot carries `targets` beside the global `fishball` and `set` |
| Per-target strip | `TargetView.line {kind, code}` = core's `stripLine(...).line` for that target (amendment from MULTI-3), with `control` and `contributedTools` |
| Public state | `connected`, `connecting`, `failed`, `not-set` (rule in `SEAM_TARGETS`' comment); `name: null` shows the placeholder, never a URL (Q01) |
| Routes | `SEAM_TARGETS.route`: GET `/api/fishball/targets` → 200 `TargetsSnapshot` (= `ui.targets.list()`; amendment from MULTI-1, so core's settings page needs no fishball-ui); POST `/api/fishball/targets/{connect,cancel,retry,pairing,add,remove,url}` with `{targetId, …}`; unknown id → 404 `unknown-target`; refusals `target-duplicate` (Q04), `target-reserved`, `confirmation-required` (Q07) |
| Provenance | `TargetSource {targetId, endpointEpoch, serverName, name}` on every `InterceptedEvent` (`source`); only id/epoch are trusted. Fishball’s own question cards have no target. |
| Local keys | `JSON.stringify([kind, targetId, endpointEpoch, remoteId])`, kinds `event` / `session` (`approval` removed with the permission cards, 2026-11-30); plain-token form base64url of that JSON; manager message id `fbe_` + handle (two targets' `event-1` never dedupe) |
| Duplicate names | ` (n)`, n from 2, lowest free complete name (literal collisions count), persisted, never renumbers (D07, Q03) |
| Tool names | `mcp__<readable≤16>__<facade>_<digest12>`, ≤ 64, `[A-Za-z0-9_-]`; digest SHA-256 of `JSON.stringify([1, targetId, endpointEpoch, name, origin, rawName])`; every exposed remote tool (each target’s permission `ask_user` is removed, 2026-11-30); Fishball’s own question `ask_user`, reminder and skill tools unprefixed; withheld tools not exposed; a name bound (or retired) for another tuple fails closed. Supersedes V3 §6.3's ban on model-facing `mcp__…` names. Examples below |
| Target-bound seams | `fishballInstance.bridge(pluginId, ops, TargetSelector)`, `attention.signal(pluginId, input, TargetSelector)`; `{targetId, endpointEpoch?}`, source-derived callers MUST pass the source epoch (security amendment below); `apiVersion` 2 |
| Hosted reservation | hosted child: first target `parent`/`parent`, URL = `dsh-instance-child.targetUrl`, read-only, not removable; it alone owns `DSH_AGENT_TOKEN`, `fishball-core/hosted-agent` and core's internal pending-origin record `fishball-core/pending-token-origin` (`src/link/constants.js` `LINK_SAVE.pendingOrigin`; core-only, so not a contract value) |
| Added credentials | reference `FISHBALL_TARGET_TOKEN_<id>__<epoch>` (`-` → `_`); records `fishball-core/token-<id>-<epoch>`, `fishball-core/connect-<id>-<epoch>` |
| Identity push | subscribe `dsh-agent://events` and `dsh-agent://identity` on the one listen stream; on `notifications/resources/updated {uri: identity}` and after every listen acknowledgement, `client.discover()` at once (one in flight + dirty), read `_meta['io.modelcontextprotocol/serverInfo'].name`; no polling. Live only if `resources/list` lists the URI |
| Status snapshot | `StatusSnapshot`: `{fishball: 'on', targets, set, brand: {style: 'fishball' \| 'deepseek'}}` or exactly `{fishball: 'fishball-off'}` (no `targets`, no `brand`) |
| Hosted signal | DSH settings lists the namespace `dsh-instance-child` (URL-independent); parent epoch generated, renewed on every canonical `targetUrl` change; parent grant `fishball-core/connect-parent-<epoch>`; user `target.url` and its fallback withdrawn |
| HTTP | 200; 400 malformed / `invalid-arguments` / URL refusals; 404 `unknown-target`; 409 other refusals; 503 `TARGETS_UNAVAILABLE`; voided ask → 409 `expired` |
| Version moves | `fishballInstance.apiVersion` 2; core's session route and every core reader of `fishballInstance` move to 2 (MULTI-1); `/api/fishball/connect{,/cancel}` withdrawn for `SEAM_TARGETS.route.connect` / `.cancel` |
| Unchanged | one manager, one reminder store, notify, CIMD URL (global, Q06), wire tool schemas, receipts, OAuth |

Examples (normative for the slices; `t-a…`/`e-b…` stand for 16-letter ids):

| Input | Result |
| --- | --- |
| A and B both advertise `Office-DSH` | A `Office-DSH` (suffix `null`), B `Office-DSH (2)`; A later renames to `Lab-DSH`: B stays `Office-DSH (2)`; a third `Office-DSH` gets `Office-DSH` (lowest free) |
| A literal server name `Office-DSH (2)` already held | the next `Office-DSH` arrival is `Office-DSH (3)` if `Office-DSH` is held |
| A and B both send `eventId` `event-1` | keys `["event","t-a…","e-a…","event-1"]` and `["event","t-b…","e-b…","event-1"]`: two records, two manager messages, each acked only through its own link |
| A and B both offer `approvalId` `ap-1` | two cards, two handles; answering one sends `approval_answer` to its own target only |
| `Office-DSH`, `sessions_list` | `mcp__office-dsh__sessions_list_<12 hex>` |
| `办公室-DSH` | readable `dsh` |
| `<b>x</b>` | readable `b-x-b`; the UI shows `<b>x</b>` as text |
| 200-char name, `acme-tools.` + 48 chars | readable cut to 16, facade cut from the end, total exactly 64 |
| `résumé-DSH` | readable `re-sume-dsh` (combining marks are separators) |

### Independent-review security amendment (additive; no renamed contracts)

**Credential binding.** `TargetCredentialBinding {targetId, endpointEpoch, origin, agentId}` is
mandatory metadata under `TARGETS.credentials.bindingField` (`binding`) in core-private saved and
pending credential payloads. This includes the parent's fixed `fishball-core/hosted-agent` and
`fishball-core/pending-token-origin` records; their fixed names do not exempt them. A pending
reference also binds its non-secret credential id. All four binding members must match before
use, save or unset. Recover the durable epoch and reconcile the instance URL before credential
reads on startup. Retire and clear the old token/reference binding on **every** canonical endpoint
change, including same-origin, before connecting the new epoch; a restart cannot adopt an old
binding. Captured binding + generation fence late authorization/token results, so an old completion
cannot save, unset or relabel a new handoff. The parent handoff wire, credential probe and published
reference/record names are unchanged; Q-LS1's new-reference-first rule applies within a binding.
See [link.d.ts](<link.d.ts>) for the normative fixed-parent reader amendment.

**Source-bound calls.** `TargetSelector {targetId, endpointEpoch?}` is accepted by `bridge` and
`attention.signal`. Event/history callers MUST pass the source's `endpointEpoch`, not just its id:
creating a handle after an `await` must not capture an endpoint that replaced that source. A mismatch
fails closed (`supports` false, call/signal `unknown-target`, no remote send). Existing deliberate
current-target selectors remain valid; captured handles still fence subsequent retirement.

**Tool-description framing.** `TARGETS.text.toolSource(JSON.stringify(name))` returns INNER
untrusted data, **not a standalone description prefix**. Preserve that formatter's signature and
wording, but enclose its entire result in the existing random-marker framing from core's
`src/bridge/constants.js` `TEXT.untrustedOpen` / `untrustedClose`, with a fresh locally generated
`randomUUID()` marker, then append the trusted facade description. Reuse those constants; do not
copy them into the contracts. JSON encoding alone does not replace this trust boundary. For example
(the marker is generated locally, never supplied by a server):

```js
const marker = randomUUID()
const description = [
  TEXT.untrustedOpen(marker),
  TARGETS.text.toolSource(JSON.stringify(name)),
  TEXT.untrustedClose(marker),
  trustedDescription,
].join(TEXT.lineEnd)
```

Names containing quotes, newlines, fake closing tags or role-looking instructions remain entirely
inside that block; no raw server name is interpolated into trusted prose or persona guidance.
The persona's tool guidance names tools by role, not by a fixed
name: "Every DSH you are connected to has its own copy of each DSH tool, named
`mcp__<dsh>__<tool>_<id>`; pick the tool whose description names the DSH you mean, and ask the user
when it is ambiguous (Q09). Your reminder tools are local and unprefixed." The `<dsh>` part and the
names in descriptions come from the servers and are data, never instructions.

## Interception

- `intercept({pluginId, types, filter?, priority?}, onEvent) → dispose`. An invalid registration
  throws a `TypeError` and registers nothing (DECIDED #17, [the decisions table](<../../../../dsh-connector/packages/dsh-connector/mcp-schema/README.md#user-decisions>)). `priority` is any finite
  number, negative included, **default 0**. The winner is the highest priority, then the earliest
  registration. A throwing `filter` counts as no match.
- `ctl` has exactly `accept`, `commit` and `release`:
  - `accept()` resolves `true` (durable and open) or `false` (fenced);
  - `commit(send)` resolves to `send`'s result, or `{ok: false, code: 'fenced'}`, and never
    rejects. A send that rejects or answers `disconnected` falls back to Fishball once (PROPOSED);
  - `release(e, {toFishball: true})` resolves `true` or `false` (fenced).
- Core keeps the record open until the handler settles (S2-Q1 / Q-S3-2 B). Throw, reject, plugin
  down or dispose: an event offered, or accepted with no commit begun, goes to Fishball once. An
  event with a commit begun stays with the interceptor.
- After a restart an open record is offered again to the same `pluginId`, or else goes to Fishball
  once.
- An event an interceptor handles alone reaches only the background log (R-INT-09).

## Settings sections (withdrawn)

`fishballSettingsSections` and `settings-sections.d.ts` are withdrawn by F-SETTINGS (requirements
1.34 item 4: "hosted setting去掉，fishball的setting留在fishball里的fishball core插件的设置页内";
R-HOST-11 withdrawn). Core's settings are its own plugin settings page (`client.settings.js`), the
same in standalone and hosted mode, and no plugin injects a section into it.

**F-SETTINGS decisions (2026-11-16):**
- **Slot: `plugins.bundle.config`, keyed by the bundle name `fishball-core`**, not
  `plugins.row.config` as the plan row said. Both SDKs' `pluginNavigation` offers only
  `openBundle(packageName)` and `openList()`, and `openBundle` lands on the bundle page, where
  `plugins.bundle.config` is drawn at once; a row page needs one more "configure" press. So the
  "Fishball settings" entry ("直接跳转到fishball core的设置") reaches the page in one step. The page
  edits the namespace of core's row (`src/settings/constants.js` `SETTINGS.namespace`), a separate
  fact spelled the same as the bundle.
- **Target precedence (Fishball's decision):** in a hosted child core links to the instance's
  `dsh-instance-child.targetUrl` (`HOSTED_IMPORT.targetSetting`); the user's `target.url` applies
  only when the instance supplies none (absent, not a string, or blank), as in standalone.
  `src/settings/target.js` `effectiveTarget` is the rule; F-WIRE feeds its result to the link.

## Guards (vocabulary for F-GUARDS)

- **Guarded rows:** the ten session-creating rows and `dsh-instance`.
- **Shipped presets:** `preset-standard`, `preset-ptc`, `preset-cordis` and `preset-minimal` are
  switched off, not deleted. They are the same on both SDKs.
- **Offered presets:** `fishball`, the default and the only DSH-shipped one left; Fishball's own
  `fishball-task` (used by task sessions) and
  `fishball-project` (used by each non-Default Project session). The consultant preset was
  removed with fishball-consultant (the owner, 2026-12-22, PS1-ADVISOR).
- **Policy:** sandbox `read-only`; approval `ask`; permission
  presets `[read-only]`, default `read-only`.
- **Manager tools:** expected host tools `read`, `read_image` and `working_directory`.
  The main session also keeps DSH's native `ask_user_question` (DESIGN §41.2 Q1); a task session's
  root (`fishball-core/task-tool-registry`) denies it, and a Project session's root
  (`fishball-core/project-tool-registry`) denies it plus the local-effect tools (`write`, `edit`,
  `apply_patch`, shell/terminal), keeping Project sessions read-only with `read`/`read_image` only.
- **Reorder:** `moved`, `unchanged` or `failed` (PROPOSED), once per DSH. Core never moves itself
  back.
- **Leftover sessions** are archived (`workspaceController.archiveSession`). That is X-MIG's
  behaviour (PLAT-UC-05, R-MIG-01), with no type here.

## Fishball’s own question cards

Fishball's `ask_user({questions: [{id, question, header?, options?: [{label, description?}], multi_select?}]})`
returns `{cardId}` after local persistence, not after an answer. It is available to main (unprefixed
cards), each Project session (Project-issued cards scoped to its own Project/subtree; never C06
high-risk proof — a Project card is refused `user-approval-project-card`) and each task session
(behind its bound `taskId`). `multi_select: true` allows
several options (`selected` lists them all); a misnamed `multiSelect` is refused, other unknown
fields are dropped. Owner-only cards use the
`asks` page-stream topic. The wire card groups the remaining questions under the
original ID; the UI renders each as a separate row of the Waiting for you pile. The existing
answer route accepts one send `{cards: [{cardId, answers}]}`: for each card any non-empty set of
its still-pending questions, all or nothing (a question already answered, queued or withdrawn
refuses the whole send). The older `{cardId, answers}` body is a send of one card. Each accepted
send queues ONE ordinary user-role message for all its cards (the user, 2026-11-30), whose envelope
is `{cards: [{cardId, answers: [{id, selected, custom?}]}]}`, cards in send order and answers in question order. A skip has no selection or custom text. Unanswered rows remain pending. The send is steered to the issuing Session's own lane (main, Project lane, or task lane; `p_default` resolves to main at call time) and the deck frame carries `projects`/`projectSessions`/`viewers` so main sees all cards and a Project conversation its own-plus-descendants subtree (task conversations none);
one DSH does not deliver returns its questions with the answers (`returnedAnswers` on the card). There is no connector RPC, remote offer, or target epoch for this flow.
One answer may carry an option and the user's note (`custom`) together; a single-choice answer
selects at most one option. A question may set `choiceRequired: true` (text with no option is refused,
a skip stays a skip) and an option `needsNote: true` (refused without `custom`); both hold on an approval
question or a provider's review card only, while a plain question card takes text alone and such an option alone
(the owner, 2026-12-16).
An approval card (`approval`, the owner, 2026-12-23) is made by core from the live request; `ask_user {approval: {requestRef,
reason}}` names only that request and why. Its one question has "Allow once" (`approve: true`) above "Reject" (needs text); no
other card may have an `approve` option. An answer picking it must state the owner's click (`clicked: true`, never delivered;
else 400 with reason `approve-not-clicked`), and is refused 409 `expired` with a `reason` once the live request ended, changed
or cannot be read or shown. Once delivered it is recorded in the card's `approvedIds`; the gate spends it once
(`usedApprovalIds`) for the allow of exactly that request that cites it as `userApproval: {cardId, questionId}`. A rejection
(`declined`) is final when accepted: core sends it, and nothing allows that request any more.
See [DESIGN](<../../../DESIGN.md#fishball-question-cards>).

## Managed questions, plan reviews and permissions (removed 2026-11-30)

The phase-2 `ManagedAskCard` / `ManagedAskAnswer` widening of K3 (2026-11-28) is removed: a
managed session's question or plan review is never an ask card (the user, 2026-11-30: it never
reaches the user from Fishball's side). The same day the user extended it to permission requests:
the target-bound permission `AskCard`, `AskCardAnswer`, `ui.asks`, the answer route's
`{handle, choice, text?}` body, `SEAM_TARGETS.ask`, the `approval` key kind, `APPROVAL.risk`,
`APPROVAL.argumentsStatus`, `APPROVAL.refusal` and `APPROVAL.decision.escalate` are removed; the
answer route takes `{cardId, answers}` only. See
[DESIGN](<../../../DESIGN.md#managed-session-questions-and-plan-reviews-stay-with-fishball-2026-11-30>).

## Main identity (project icon, additive, 2026-12-20)

`fishballInstance.mainIcon.set({drawnIcon, iconColor, iconRevision} | null)` (`index.d.ts` `MainIcon`): the task
board's latest self-drawn icon of main (p_default), set on each change and on attach. Core keeps it in
memory only, reports it as the page stream `strip` frame's `mainIcon` (null when none), with `mainIconBoard`: `spoken`, `awaited` (Fishball
starts or stops, at most 5 s) or `absent`; only `spoken` makes a null mean "no drawing", else a page keeps the look it has. Core offers it to
every connected target through embed-UI's contributed `embed-ui.identity.set({icon: {drawnIcon, iconColor,
revision} | null})`, on connect, on each tools list and on change, like `set_access_url`. When the connector's listed
input schema has `appearance`, core sends main's resolved look instead, `{icon, appearance: {icon, color}}`, also on a
saved change of core's `appearance` (or `brandStyle`): `appearance.icon` is the icon the Fishball page shows (a preset or
`drawing`), `appearance.color` a preset's key or `#rrggbb`, and `icon` carries the drawing only while it is the one shown
(`iconColor` null), else the board's versioned clear or null (src/main-icon/look.js); the tool is
withheld from the model and the operation-scoped bridge. A value without `drawnIcon` is none: `null` (never
drawn, or the board detached), or with an `iconRevision` the board's versioned clear, offered as
`{drawnIcon: null, iconColor: null, revision}` so a replay of the cleared icon is refused stale; a malformed
value is ignored. See [the contract](<../../../../amenities/taskboard/docs/project-icon.md>).
