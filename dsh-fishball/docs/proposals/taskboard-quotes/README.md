# Task board: read here, instruct Fishball in chat

**Proposal for review · staging 9ef195d7 · no product changes.** Keep the board in the right sidebar of Fishball’s manager conversation. It answers “what is running, what is waiting, and why?” A card no longer opens a task. It puts the task in the owner’s message as a quote. There is no comment thread, second composer, or new MCP tool.

[Open the offline mock](<board.html>). Click **Run the smoke suite**, type an instruction, then click a second task. Remove either quote with ×. The arrow sends only to the mock transcript; refreshing clears the example. The sun switches themes. The sample shows both a daily cap and cards without a cap.

## 1 · What the board counts

**Open tasks by status** is a partition into four labeled count cells, not a meter or a filter. Keep their order stable: In progress, Blocked, Awaiting review, To do. Show zero counts; color is supplementary. Count each distinct open task, including parents and children, once in its host status. Neither tree collapse nor shared sessions change the denominator. Exclude Done and Dropped entirely; do not introduce a review queue.

**Average progress of open tasks** sits below a divider. Use a single neutral fill and a percentage: round the arithmetic mean of the same open tasks’ reported 0–100 progress values; count a new task’s zero, do not weight parents, sessions or time. In the mock: **2 / 1 / 1 / 1** gives five open tasks; **(60 + 25 + 90 + 25 + 0) / 5 = 40%**. One Done and one Dropped task are still in Completed. This replaces staging’s Done / non-Dropped bar; it is not a prediction or percent of the project delivered. It can fall when a near-complete task closes. At zero open tasks, show “No open tasks” and no meter or percentage. Keep Completed reachable. At narrow widths, wrap the four cells into two rows if labels do not fit.

## 2 · A read-only card

- **First:** title, status, reported progress for open work. A quote glyph explains the action; it is not an extra tab stop. Preserve tree indentation, inline child/long-note disclosures and the collapsed Completed group. Only a root with a wholly closed subtree belongs in Completed; its count is roots, not open-task summary units. Closed cards can be quoted too.
- **Activation limits:** show a clock chip only for an actual gate, e.g. “≤ 3 wakes/day”, “≥ 4h apart”, or both in one chip. A missing daily cap and minimum interval produce **no element**, not a dash or “No limit”. Daily caps use the board’s local day; minimum intervals are elapsed time. Duration/unlimited concerns expiry, not frequency. Show an expired routine as a wake warning, not a default duration chip.
- **Sessions:** count this task’s active attached identities (target, epoch, session), confirmed running in this snapshot. Write **1 session running** or **2 sessions running**. Never count idle, unknown, ended or unassigned; a shared session counts once on each task it serves. List compact short ID, title, localized running/idle/unknown and shared marker when applicable. With many bindings show the first two (running first), then a sibling “+N sessions” disclosure in place. Use the same inline list on disclosed closed cards with bindings. A stopped session does not by itself mark a task done.
- **Wake and context:** replace only the old running copy. With zero confirmed running, omit the count; show the host’s due/next wake and reason, unknown, held, paused or expired message as applicable. If work is running but the host says held/expired, retain **both** facts; never mask unconfirmed delivery. A routine that has expired while work is running has closed its schedule, not necessarily changed the status to Blocked yet. For other context use at most one note/last meaningful activity line (prefer a blocker or review request); skip when redundant with wake/session facts. Full history, last reports and usage ledgers are available by asking Fishball, not through another detail view.

## 3 · Comment by quoting, not editing

**One large target:** activate the non-interactive body of the card (Enter/Space as well as click). The quote mark belongs to that action; a tiny icon alone is hard to discover and hit. Keep disclosure controls as siblings, never buttons inside buttons; text selection and expanding children must not add quotes. Announce “Quoted task: <title>”. Keep board position; focus the existing manager composer. Do not send, run tools, resume wakes or change status on click. If insertion is refused, keep the draft and board unchanged, explain “Can’t add a quote to this composer right now.” Do not silently redirect to another conversation.

**Use the native quote path.** In the Fishball page, `MessageNodeView` marks eligible transcript text with `data-text-interaction-source`. DSH’s chat selection reader requires a nonblank selection inside one source in the chat area. The built-in `QuoteSelectionAction` calls the session-scoped public `inputActions.insertQuote(text, summary?)`. A sidebar card is not a transcript selection. In `makeTab/TaskboardTab` use the same public action from the right-pane session slot, **after** the existing manager-session match. Do not synthesize a DOM selection, import a DSH internal editor, replace the draft or call Send. Treat the boolean return as authoritative.

*(Replaced 2026-12-23: the quoted text is two plain lines, the title and `— Task · <id>`, since DSH shows it as it is; [contract](<../../plugins/fishball-taskboard.md>).)*

Give the quote summary a “Task” label, the title and the task ID. Use `{label: localizedTaskLabel, title: task.title, detail: task.id, body: text}` with the serialized literal as `body`; omitting the required body invalidates the saved draft. **Summary is display only.** The literal body should be a single JSON object with the full stable ID and title snapshot (proper JSON string escaping). DSH serializes that text, not the summary, into an ordinary Markdown blockquote in the manager’s user prompt. Example:

~~~text
> {"id":"t_8df34bc2-25ec-4fc3-9f20-2dcbfa909814","title":"Run the smoke suite"}

Keep the daily limit. Tell me when both sessions finish.
~~~

Support multiple independently removable quote occurrences in one draft; repeat clicks follow DSH and insert another occurrence, not a toggle. Preserve existing text, ordinary session quotes, undo and session-scoped draft persistence. Never use the title or a short ID to resolve a target. Titles are quoted **data**; the owner’s prose is the instruction. Fishball re-reads each ID before acting, uses current versions/allowed transitions, and explains a stale, missing or locked task rather than substituting a same-name task.

**Placement trade-off:** the mock shows a quote block above the instruction, the normal quote-first flow. Today the native editor inserts an atomic quote at the retained caret/selection end (otherwise draft end); it does not promise a permanently pinned shelf above existing prose. Recommend keeping that behavior for a partially written draft. A mandatory top shelf in *every* draft would need a conversation-owned presentation change; do not fake it by keeping a second Taskboard draft. The offline specimen simulates the quote-first layout, not DSH’s rich-text editor or persistence.

## 4 · What disappears; what remains reachable

| Before | Proposed owner path |
|---|---|
| Detail → Sessions / Routine / Activity | No detail route, selected task screen or deep-link fallback to an editor. Active bindings, limits and urgent wake facts on the card. For history, current limits/usage, lock reason or last report, quote the task and ask; Fishball uses `taskboard_read({taskIds:[id]})`. |
| Board Edit; Add/Delete, Save/Cancel; manual note, progress, status and memo fields | Remove the entire mode and draft. Ask Fishball in chat to add a task, subtask or memo; quote an existing task to update it. Use `taskboard_add/update/memo` and attach/detach tools. Keep memos and unassigned sessions read-only when present. No write-on-click, partial whole-board save, or hidden editor. |
| Save / Remove / Renew routine | Owner gives the instruction; Fishball uses `taskboard_set_routine` (including clear/renew). Routines and requested status transitions are set only by Fishball’s tools, subject to the host rules. **In progress is not a manual target:** attach/running evidence drives it; unknown can lock transitions, expiry can block. The updater may set notes/progress, never status. Awaiting review remains a status; the owner replies in chat. |
| Delete task and its subtasks | **Genuine loss:** there is no Fishball hard-delete-task tool. Recommend Dropped for abandoned tasks, retaining history; it does not erase descendants. If erasure is required, decide on a separate guarded tool, not a concealed bulk-save path. |
| Model picker and safety controls | Keep the board’s top-right gear. Settings retains the Fishball DSH model picker/Off, saved-but-unavailable model, failure state and privacy note; no model means no update request. Owner Stop in the manager conversation aborts the turn and latches automatic delivery. Settings → Resume or the owner’s next *sent* message clears it. No invented per-task Stop. Keep Enable imported tasks, held count and blocked-import explanation. |

**Navigation invariant:** settings is the only new board screen. Replace its gear with Back/× in the **same fixed header slot and hit rectangle**, including at 320px; restore gear/focus/scroll on return. Inline toggles likewise collapse where opened. Quoting is an insertion, not navigation: neither the card nor the board needs Back. Keep the host’s existing sidebar launcher/close semantics; no separate comments window.

**Cutover boundary for implementation:** remove UI bulk-edit and routine-write callers; audit their owner POST handlers and remove/disable the obsolete write surfaces after checking consumers. Do not remove the underlying Fishball tools, global settings writes, read routes, manager gate, stream/fallback, import, or host rules. Update the plugin guide and status/routine copy that currently directs the owner to edit. No such changes are made by this proposal.

## 5 · Review questions and recommended answers

1. **Keep a meter as well as the partition?** Yes: the labeled open-task mean conveys progress within an unchanged status. Use count cells, not a second colored bar.
2. **Must every task quote precede pre-existing prose?** Prefer the native caret for a mid-draft click; quote-first already yields the requested order. Require a host design decision before insisting on always-pinned blocks.
3. **How much of the old detail belongs on a card?** Keep sessions, set activation gates, current wake and one context line; the owner can request the rest. Don’t reproduce tabs inline.
4. **Is dropping sufficient instead of deleting?** Recommend yes. Explicitly confirm the loss of subtree erasure before removing Edit in product.

## Source map and acceptance checks

- [Board UI](<../../../../amenities/taskboard/client.js>): `Summary`, `WakeMeta`, `FullRow/CondensedRow`, `Screen`, `Settings`, `makeTab`. [Host view](<../../../../amenities/taskboard/src/view.js>): `wakeOf` and `taskView`; [plugin contract](<../../plugins/fishball-taskboard.md>) §§3–7. [Fishball transcript](<../../../packages/core/ui/fishball-page/client.js#L688-L696>).
- DSH 0.2.2-rc.3: native selection action (`@deepseek-ai/dsh-message-quotes` `src/client/QuoteSelection.tsx`), session slot binding (`@deepseek-ai/dsh-client-ui-conversation` `src/client/apply.ts` lines 317–334), public input contract (`@deepseek-ai/dsh-client-ui-conversation` `src/client/contract/input.ts` lines 258–271), quote node insertion (`@deepseek-ai/dsh-client-ui-conversation` `src/client/input/editor/runtime.ts` lines 348–382), draft-to-prompt serializer (`@deepseek-ai/dsh-client-ui-conversation` `src/client/input/prompt.ts` lines 52–87).
- Product acceptance: zero/one/two running; unknown + running; unknown only; one session shared across tasks; expired while running; held or unconfirmed wake; daily-only, interval-only, both and absent limit. Zero open, closed parent with open child, progress 100 but status still open. Confirm counts do not change on collapse.
- Quote two identically titled tasks, a multiline title with quotes, an already quoted task and a removed/renamed task. Verify literal IDs/titles in the **manager’s sent text**, draft preservation after reloading existing prose and two task references, independent removal, undo, no implicit send, keyboard focus, locked/foreign session rejection. Verify all settings actions and same-slot Back in narrow/light/dark layouts.
- Browser evidence of the standalone mock, not product integration: [dark before](<screenshots/dark-before.png>) · [dark after](<screenshots/dark-after.png>) · [light before](<screenshots/light-before.png>) · [light after](<screenshots/light-after.png>).
