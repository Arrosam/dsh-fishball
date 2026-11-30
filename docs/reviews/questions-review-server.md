# Server review: Fishball question cards (questions.js and its neighbours)

Reviewer: review-server, 2026-11-30. Branch `questions-merged-send`.

Scope: `src/asks/questions.js`, `question-shape.js`, `routes.js`, `constants.js` (tool texts), `index.js`/`store.js` (managed rows), `notices.js`, `events/handover.js`, `src/main/index.js` wiring and `src/persona.js`.

Two code states are reviewed:

- **HEAD `caa3a0f2` (= staging).** This is what the users ran. Unless marked otherwise, line numbers are HEAD's (`git show HEAD:<path>`).
- **The lead's current uncommitted rewrite (WIP).** Replies are held in the outbox and handed over only at true idle through `events/handover.js`. Each send is one combined `{cards:[…]}` message, all or nothing. A user Stop gives the questions back, and a teardown hands the reply over once more. It is reviewed in its own section.

DSH host behaviour comes from `@deepseek-ai/dsh-agent-loop` **0.2.1-rc.2** `lib/index.js` (read-only copy at `/Volumes/SSD1/GitHub/dsh-smart-prompt/node_modules`). I could not read the installed 0.2.2-rc.3 directly. The repro below ran on 0.2.2-rc.3 and shows the same behaviour.

## Evidence I ran

- `node scripts/test.mjs fishball-core --file=manager -- --test-name-pattern=MGR-QBATCH` (working tree, earlier WIP state): 8/8 pass.
- `node scripts/test.mjs fishball-core --file=zz-repro --against=HEAD -- --test-name-pattern="ZZ-REPRO.*parked"` (the sibling repro agent's scratch cases, on HEAD source, DSH 0.2.2-rc.3): 2/2 pass. Both show the failure:
  - Card A's reply wakes a turn, and card B's reply is POSTed during that turn.
  - The turn ends by user Stop (`cancel({kind:'user'},{keepInbox:true})`) or by a model error.
  - Result: `admitted: ["A"]`, `inbox after: {"nextTurn":1}`, `status: "idle"`, `model requests: 1`, `open cards in panel: 0`.
  - B is parked in DSH's queue, nothing wakes it, and its rows are already gone from the panel.

---

## Critical

### C1 (HEAD). A reply sent while Fishball is busy is queued with `followup` and parked for good if that turn does not end normally. This explains B3, and most likely B2. CONFIRMED (repro above)
- **Where:** HEAD `questions.js:121-123`. `deliver` calls `live.followup(...)` whatever `live.status` is. There is no idle or turn-end follow-up, and `recover()` runs only once, at app ready (`main/index.js:227`).
- **Failure:**
  1. The panel's `sendAll` fires one POST per card at the same moment (HEAD `client.asks.js:777`).
  2. The first POST wakes the idle manager. Every later POST lands while that turn runs and is appended to `inbox.nextTurn`.
  3. DSH runs the next queued turn only from inside a turn that ends normally (agent-loop `turn()` `:1037-1041`).
  4. If the turn throws (user Stop, provider error) or is `blocked` (a pre-step reject), `kick()`'s `finally` goes idle with `wakeRequested === false`. A followup on a running, non-aborted agent never latches a wake (`wakeDriver` `:854-858`). So the queued replies stay parked until something unrelated wakes Fishball, or until the next app start.
- **Result:** "only the FIRST card's answers reach Fishball" (B3). The footer's partial send behaves the same when Fishball is mid-turn (B2).
- **Cause:** this is the only core path that calls `followup` on a busy agent. `events/delivery.js:23-26` documents this exact hazard, and events and reminders avoid it by handing over inside `runMaintenance`.
- **Fix:** hold the reply and hand it over only at true idle (`createHandover().handOver`), driven by the idle edge. The WIP does this.
- One combined message alone would **not** fix it: a single reply is parked the same way when the running turn is stopped.

## High

### H1 (HEAD). Questions leave the panel when a reply is *queued*, not when it is admitted, so a parked reply is invisible. CONFIRMED
- **Where:** HEAD `questions.js:128-133` writes `answeredIds` right after `followup` and `flush`. `list()` (`:202`) hides `answeredIds`.
- **Failure:** in the C1 scenario the panel shows 0 open cards, while Fishball has seen only card A. The user cannot resend different answers either: they are refused `already-settled` (`:154`).
- **Fix:** count a question as answered only on admission (`complete`). While its reply is queued, show it as held, or give it back when delivery fails (the WIP's `release`). See decision #4.

### H2 (HEAD). A queued reply that left DSH's inbox unadmitted is never sent again in that process, even on an exact retry POST, which still answers `ok`. CONFIRMED by reading
- **Where:** HEAD `questions.js:109-124`. `attempts: WeakMap<live, Set<messageId>>` marks a reply as tried. Later calls follow up only when `pending === undefined && !tried.has(messageId)`.
- **Failure:** the reply left `inbox.nextTurn` without being admitted, for one of these reasons:
  - the user removed it in DSH's queue dock;
  - a `cancel` without `keepInbox` cleared the inbox (agent-loop `:815-819`);
  - a turn claimed it and then ended before the `user/message` append.

  After that, `deliver` and the retry path (`:152,157`) both do nothing, write `answeredIds` and return `ok`. The reply waits until the next start.
- **Fix:** decide each reply by its claim outcome (handover.js `claimVerdict`). The WIP does this.

## Medium

### M1 (HEAD). A failed enqueue or flush leaves the reply claimed: a *changed* answer is refused `already-settled`, and the old answer is delivered at the next start. CONFIRMED by reading
- **Where:** HEAD `questions.js:161-164` persists the outbox entry before `deliver`. If `followup` throws, or `flush` returns false (`:126`), the call answers `operation-failed`, but the entry stays.
- The existing test covers only retrying the *same* answer.
- **Fix:** remove the share again on refusal. The WIP `release`s when the hand-over job rejects.

### M2 (HEAD and WIP). Dedupe reads the session log (`admitted` scans `snapshotEvents()`), which core's delivery design deliberately avoids. SUSPECTED
- **Failure:** the manager log is compacted, cleared or replaced inside the crash window (a completion write that did not land). The next start then hands the same reply over again.
- `events/delivery.js:28-34` rejects this approach for events. It is also a full-log scan on every hand-over.
- **Fix:** accept the window and document it as an edge case, or rely only on the watcher plus the flush fence.

### M3. Managed question rows: a partial send is only collected in core, and nothing reaches the session until every row of that call is answered (it looks like B2). CONFIRMED by reading
- **Where:** `index.js:255-258` stores `collected` and returns `ok`. `cardOf`/`pendingQuestionsOf` (`store.js:100-104`) then hide those rows.
- The user sees the rows vanish while the managed session gets nothing. This is by design (the connector takes one batch per call), but nothing tells the user. See decision #3.

### M4 (HEAD). `recover()` can still park a reply. SUSPECTED
- **Where:** HEAD `questions.js:113`. When a turn is running at recovery (`service.resumePending()` runs at the same time, `main/index.js:226-227`), the re-wake is skipped, and that turn may end abnormally (C1).
- The tail re-queue (`:116-120`) can also move the reply behind the user's own queued input.
- **Fix:** as C1.

---

## WIP rewrite (current worktree): review

What it fixes:
- **C1, H2, M4:** fixed in principle. Replies are handed over one at a time inside `runMaintenance`, driven by `idle`. The outcomes come from `createHandover`:
  - admission → `complete`;
  - user Stop or inbox removal → `release`;
  - other drops or teardown → one more hand-over, then `release`.
- **H1:** partly fixed. Held questions still leave the pile (`list()` hides `queuedIds`), but a failed delivery brings them back.
- **M1:** fixed for a rejected hand-over job (`release`).
- **Combined send:** `answer(cards)` validates every card first and refuses the whole send on the first refusal. It writes one share per card with `cards: [cardIds]` and one messageId. The `retryOf` exact-repeat check and `partsOf` rebuild the identical text for retries and recovery. This is correct as far as I read.
- **`routes.js`:** `{cards}` takes precedence, and `{cardId, answers}` is mapped to a one-card send. Fine.
- **`question-shape.js`:** `validReply` checks `cards` (non-empty, distinct, non-blank). Fine.
  - It does not check that `cards` includes the record's own cardId. A corrupt record would then never be found by `partsOf` and would stay in the outbox, claimed. Low.
- **`events/handover.js`:** `await agent.followup(message)` is harmless. `followup` is synchronous in agent-loop, and a sync throw already rejected the async job; awaiting only also catches an async (mocked) rejection. `delivery.js` (`task.catch`) and `reminders.js` already handle a rejected job, so no caller regresses.

What is wrong or risky:

### W1 (High, SUSPECTED). `if (handed.size > 0) return` in `tryHandOver` can wedge every later send for the rest of the process
- `handed` is cleared only by handover outcomes: `user/message`, `turn/end` after a claim, `agent/inbox/discarded`.
- **Failure:**
  1. The reply is handed over, and the wake latched in maintenance should start a turn.
  2. The agent object is disposed or replaced before any turn on it claims the message. This could happen on a row reload, an archive/unarchive, DSH unloading the idle agent, or the maintenance release being skipped for a disposed signal (agent-loop `:841`).
  3. No outcome event arrives on the old agent, so `handed` keeps the id. Every later send answers `ok` and is never delivered: B3 again, now for all cards.
- **Fix:** remember the agent with each handed id. In `tryHandOver`, if `resolveAgent` returns a different object, or the handed id is neither pending in that agent's inbox nor admitted while it is idle, treat it as `redeliver` (`again`). At minimum, add a test that disposes the manager between hand-over and claim.

### W2 (Medium, CONFIRMED by reading). After `release` the user's marks are gone
- When the questions left the pile, the client's `marks.keep` pruned them. The questions come back blank, with no reason shown (only a log line, plus a fresh notice: see L2). See decision #1.

### W3 (Medium, CONFIRMED by reading). The order of held sends after a restart is not the send order
- `outstanding` is rebuilt from `table.entries()` order (cardId UUID keys), and `tryHandOver` takes the first key with parts.
- **Fix:** store a sequence number or `queuedAt` on each share and sort by it. An existing test ("two queued singleton answers recover exactly once in submission order") passes only while both shares are on one card.

### W4 (Low). The crash window is not atomic across cards
- A crash between the per-card `table.put`s leaves the later cards unclaimed (benign, as commented). The recovered message then carries fewer cards than were sent. DESIGN's "all or nothing" sentence should say "except a crash during the write".

### W5 (Low). `retried` and `handed` are in-memory only
- A teardown re-hand that survives a restart is retried again without limit across restarts. This is acceptable.

### W6 (Low). A send accepted while Fishball is busy answers `ok` but stays in core
- It is not in DSH's queue dock, so the user sees no "queued" entry, and Stop on the running turn does not touch it. That is consistent with DESIGN's "a busy Fishball finishes its current turn first". See decision #2.

## Low
- **L1.** `notices.js:106` prunes `seen` to open cards. A card whose questions are all held leaves `list()`, and on `release` it is announced again. In HEAD, a returned managed batch can do the same. This contradicts the module header's "No re-notify … even if a row leaves and comes back". Either keep `seen` for held cards, or update the header.
- **L2.** `list()` hides held questions, but `withdraw` reports them as answered or skipped. This is consistent; mention "held" in the tool description only if the model is ever meant to know.

## Nit
- WIP `questions.js` has lost its trailing newline.
- `Q.running` was removed. I found no other reader.
- `routes.js`: a body with both `cards` and `handle` is treated as a question send. Fine, but the header could say so.

## Tool description and persona accuracy
- HEAD texts ("one message per cardId") matched the HEAD client but not the target behaviour.
- The WIP description (`constants.js`) and persona line are accurate: one message per send, `{cards: [{cardId, answers}]}`, later messages carry only the new answers, and an empty selection means skipped.
- **Inaccurate:**
  - **README.md and contracts/README.md:** "if it is busy, the current turn finishes first" should say that core holds the send and delivers it as its own next turn.
  - **DESIGN "Deliver the answer"** still says "removing a queued card reply does not revoke the stored card answer". The WIP now gives the questions back on Stop or removal. Fix one or the other (decision #1).
- `ask_user_withdraw` description: accurate.

## Needs a user decision
1. **A reply that never reached Fishball** (the user's Stop of the claiming turn, removal from DSH's queue, or two failed hand-overs). Options:
   - (a) back to the pile, blank (WIP);
   - (b) back to the pile with the earlier answers pre-marked;
   - (c) keep it claimed and deliver at the next idle (current DESIGN text).
2. **A send made while Fishball is busy.** Should it be held by core and arrive as the next turn even if the user stops the running turn (WIP)? Should it show as queued anywhere?
3. **Partial managed-question sends (M3).** These are silently collected until the call is complete. Should the footer say so, should the rows stay visible as "waiting for the rest", or should a partial managed send be refused?
4. **Held questions in the panel.** Should they vanish (HEAD and WIP), or show as "sent, waiting for Fishball" until admitted? This decides whether a stuck delivery (H1, W1) is visible to the user.
