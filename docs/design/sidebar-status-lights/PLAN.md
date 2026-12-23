# Fishball · session status lights

**One slot per session: replying → failed → needs an answer → unread → empty.** Show the first true fact, never consume the others. Keep title weight separate. [Try the combinations](index.html).

Evidence: `4e724ec1a`, paths under `dsh-fishball/packages/core/` unless noted. **Page** = `ui/fishball-page/client.js`, **Q** = `src/asks/questions.js`. DSH references are installed `@deepseek-ai/dsh-*` packages, 0.3.0-rc.2.

## Keep the existing signals, change the precedence

- **Spinner:** retain `status.running ?? list.byId[id].running`, strictly true. DSH supplies list baselines and `api-session/status`; false stops it, revealing the next fact. Today `pendingInteraction` (approval, plan-review, question) beats running; unread failures alone get red, and the rail ranks running last. Replace both orders, not just the colours (Page:313–325, 3098–3118, 3544–3547, 3723–3724, 3951). *Owner, 2026-12-23: a session that waits for him on DSH's own question, approval or plan review is not replying, although DSH keeps its turn open. No spinner and no "Replying" there, nor in what a folded parent or the rail repeats: yellow, or red before it if the previous reply failed; the spinner returns once he has answered.*
- **Green:** keep `completionUnread`, not “successful”. Today it shows only below waiting/running and without `completionFailed`. A completed, failed or cancelled turn can be unread; manual unread also counts. A visible focused open main view suppresses natural unread, then acknowledges after the loaded turn renders. Explicit read or switching into the loaded view clears existing manual unread; focus alone does not. Reading is shared across windows, survives refresh, resets on Host restart (`client-ui-session-status/src/client/status.ts:185–195`, `README.md:30,44–47,65,96`).
- **Bold:** no conflict. Keep 600 for unread **or** current; clear only when neither. Unread also emphasizes own, not inherited, time (Page:3330–3337, 3366–3372). Green therefore always accompanies bold; red, yellow, spinner and empty do not themselves change weight. Reading a failure can remove unread without removing red.

## Yellow · one actionable destination

Use the server’s global `asks` frame, not the filtered deck: main sees everything and ancestors see subtrees (`ui/client.asks-model.js:43–85`). For each open card with at least one pending non-notice question, add **one** destination ID to a set. Include ordinary and skippable questions, feedback, step/final reviews and approval choices. Exclude Skip-only notices, informational rows and held/queued answers awaiting delivery. A mixed card counts until its last actionable item leaves. Respect review-first classification (`ui/client.asks-model.js:24–31,156–167`; `src/asks/constants.js:5–9,50`; Q:450–456,1110–1123).

- Main and Project issuers, including projected reviews: use the current `card.sessionId` directly (default/unscoped projections → main). Never infer from the viewer, subject of an approval or a Project chip.
- Task issuers have no sidebar row: use the card’s live Project → active `projectSessionId`; default, unassigned or no usable row → main, which can answer. For **any** still-answerable Project or task card without a usable row (including archived subtrees), fall back once to main. Recompute on moves and restore against the complete board, not the folded view; wait for the initial board before deciding (Q:256–265; Page:3066–3092). Use the frame’s bindings, not a stale task session or every ancestor (Q:262–270,324–336,1101–1117,1128–1153; `src/main/index.js:295–313`).
- Also retain the three native pending kinds **only on their own session** until removed; these are separate DSH interactions, not a substitute for Fishball cards. OR the two sources so duplicate signals cannot stack. Move the compact waiting word into the tooltip so the time stays put (Page:3613–3627).
- Rebuild on each authoritative frame. Answer, skip, withdrawal, close or discard removes the item; a refused/returned answer counts again only when pending. Opening, typing and optimistic submission change nothing. Yellow clears at zero (Q:450–456,776–789,995–1025).

**Delivery:** reuse the shared page topic subscription (`src/main/index.js:1263–1276`, `src/page/stream.js:75–90`, `ui/client.brand.js:373–381,587–590`). Server recomputes from durable records, queue claims and live providers on restart; republish on binding/provider changes and task moves (Q:396–412,1058–1067,1161–1184). Replace sets atomically on initial/reconnect snapshots; keep the last valid same-binding view through disconnects, not a per-window flag.

## Red · clear on recovery, not on read

Add a boolean wire projection alongside `fishballLastMessageAt` (`src/session/activity.js:7–13,42–64`). Start false. Fold committed `turn/end` events for that session (do **not** copy the message-only `surfaceOp` guard; `session/src/surface.ts:284–303`): `data.reason.kind === "error"` sets true; `completed` sets false, including a successful background reply. All other events preserve it. This makes failure visible even in the open session, unlike `completionFailed`.

Model, provider, exhausted quota and model transport failures count if terminal. Ignore a UI disconnect, a rejected send before a turn, tool errors inside a successful reply and intermediate retry attempts. Stop/abort, interrupted, blocked, forked and max-tokens are not error or proof of recovery. Opening, sending or retrying cannot erase a failure; running masks it, cancelling reveals it again. No timers, error strings or transcript reads (`session/src/types.ts:201–230`, `agent-loop/src/agent.ts:385–414,524–546`, `llm/src/error.ts:89–92`).

Use DSH checkpoint/replay and live projection frames in every window. Extend Page:3992–4002 cold reads to check **both keys** (false is known), including folded sessions. Do not treat missing data as success. Refresh/restart rebuilds the last decisive outcome; compaction replacements do not count. Join both colours only to current main/Project bindings; drop stale IDs and late old-stream frames on replacement. New sessions start from their own facts, never the old row’s cache. No polling (`session-projection/src/index.ts:293–303`, `session-data/src/state.ts:329–342`).

## Presentation

**The main slot: own session only**, even folded. *Changed by the owner's brief, 2026-12-23 (a card waiting in a folded child gave no sign, and the rail had lost staging's roll-up):*

- **Folded parent, trailing area.** The hidden spinner and count (Page:3618–3627) stay exactly as they were. Left of them, a red square if any hidden descendant's latest reply failed and a yellow diamond if any needs an answer: the slot's shapes and inks, once each however many. Up to a 260 px list (the default sidebar) such a row hides its time, which stays in the tooltip and accessible name; in a wider one the name gives up the room and the time keeps its place. Unfolded: nothing extra. With several folded levels they show on the visible ancestor.
- **Rail.** An icon's own light first; without one, the highest of its descendants' in the same order (spinner, red, yellow, green). Main has no descendants. A disabled or grouping icon shows its descendants' too.
- **Names.** The tooltip and accessible name give the path, then the shown time or state word, then the row's facts, and add one sentence per repeated state: "Child Projects “A”, “B”, “C” and 2 more: Needs an answer" / 「子项目「A」、「B」、「C」等 5 个：待答复」, three names at most, each Project name isolated (U+2068…U+2069) so its direction marks turn nothing else. A folded row names red and yellow (its count and spinner keep their own sentences), the rail all four.
- **Who counts.** Shown descendants with a session, one that failed to start included (its failed reply must not vanish; its cards are main's). Archived subtrees do not count. A card still lights one session; the ancestor only repeats it. A child error must not implicate its parent's own slot. Keep tree activity, inherited times and auto-expansion logic; manually folded children require expansion to inspect. Group-only or unavailable rows get no light.

Reuse the 12 × 12 px lane centred at (10,18) from the row start, before all indentation, even empty. Keep 36 px rows, 2 px gaps, 20 px icon seats, 14 px ellipsized names and 12 px times; hide Project times at ≤200 px list width. On the icon rail centre the same slot at (23,2) on the 24 px seat, with a fixed cutout (Page:293–311,3317–3352,3383–3388,3640–3656).

| Tooltip / accessible status | Shape in slot | Token | Light | Dark |
|---|---|---|---|---|
| Replying | 12 px open ring, 2 px stroke | `--reply` | `#465264` | `#D1D7E0` |
| Reply failed | 10 px rounded square with contrasting × | `--failed` | `#B51C36` | `#FF858E` |
| Needs an answer | 12 px diamond, 1 px outline | `--answer` / `--edge` | `#FFCD32` / `#765000` | `#FFD455` / `#FFD455` |
| Unread | 8 px solid circle | `--unread` | `#006F40` | `#4DDF99` |

Keep these inks on normal (transparent), current (`--dsw-alias-interactive-bg-active`) and hover, including hovered current. Mix main’s seed (fallback `#EC0A6E`) 30% into the row’s own fill, no hover decoration. Project colours identify icons only (`amenities/taskboard/docs/project-icon.md:59–70,82–90`; Page:3327–3331,4017–4018). Use one localized full path + ordered facts string for row name and hover/focus tooltip, including masked facts; in the wide list it waits 500 ms, on the rail it opens at once; preserve current/expanded semantics. Hide glyphs from assistive technology. No legend in the sidebar. Reduced motion freezes the open ring and twisties.

## Development and acceptance

1. Start from **staging with the Project tree**, preferably after both pending branches land. Port only the tile from `feat/main-session-appearance` (`f2d1680ef`, Page:3462–3498) into the tree’s MainRow; its older row lacks the lane. Keep `split/PS1-WORKER` (`1221fa6a3`, Page:2653–2659,3548–3551; `ui/client.asks-model.js:71,185`) lookup/icon hooks separate from routing. Neither branch is a better base.
2. Register the projection, subscribe once to asks, then share one priority selector across main, tree and rail. Keep layout and identity changes separate. Have independent tests cover:
   - All 16 combinations, explicitly spinner over R/Y/G, R over Y/G, Y over G; both arrival orders, all 20 directed changes among five displays, repeats, clearing masked facts and spinner → red → yellow → green → empty. Verify weight independently.
   - Each card type, 0→1→2→1→0, mixed/partial, held, returned and withdrawn; native waits, moves, missing bindings, replacement and nested visibility without duplicates. Every terminal outcome above, retry/stop/recovery and focused failure.
   - Two windows: act in A, read/resolve in B, reconnect A; test cold rows, refresh, restart, compaction and late frames. Check fold/rail, keyboard, tooltip, reduced motion, grayscale, light/dark, hover/current, English/Chinese and narrow ellipsis.
3. **Real DSH gate (planned):** in an isolated dev slot run a genuine Project reply, switch to main, see spinner → green → read. Generate an actual question, resolve from a second window; force a terminal provider rejection with a lab-only invalid model, restart without wiping, then restore the model and succeed. Verify red survives restart but not recovery. Never use the owner’s profile.
