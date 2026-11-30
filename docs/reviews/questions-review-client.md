# Review: the "Waiting for you" panel, client side (B1, B2, B3)

Reviewer: review-client (subagent of lead), 2026-11-30.
Scope: `dsh-fishball/packages/core/ui/client.asks.js`, the kit helpers it uses in `ui/client.js` (`press`, `pressStore`, `usePress`, `refusalText`, `topicStream`), and the ANSWER_ENVELOPE rule in `ui/fishball-page/client.js`. Core files (`src/asks/questions.js`, `routes.js`, `index.js` commitManaged, `store.js`) were read only to check what the client's requests do.

Two versions were reviewed:

- **HEAD** (`caa3a0f2`, the same as `staging`; the batching logic is from `303f1dda`). This is what the user ran when they reported B1 to B3. Line numbers marked `HEAD:` refer to this version.
- **WT**: the lead's uncommitted working tree, read at about 10:20. It adds `sendMarks`, one `{cards:[…]}` request for every own card, `ownSendKey`, Undo and `SendRefusal`, and it changes `isAnswerEnvelope`. Line numbers marked `WT:` refer to it. It was still being edited while I read it.

Test evidence: `node scripts/test.mjs fishball-ui --file=question-cards` on WT gives **46 pass and 31 fail**. Every failure is a test that still encodes HEAD behaviour: one POST per card, a lone row that sends at once with a single `{cardId, answers}` body, or `body.answers` read from the old shape. Examples are ASK-PANEL-EP-02 (`body.answers is not iterable`), ASK-PANEL-DT-01/02, ASK-BATCH-ST-01..07 and ASK-PANEL-BVA-01. The tests need rewriting for the new contract, so this run says nothing about whether WT is correct. I did not change the tree to run the tests on HEAD.

---

## Critical

### C1. Staging browsers may have run an older client.asks.js (per-card rule) — SUSPECTED, very likely contributes to B1
- Where: `HEAD:client.asks.js` as a whole; `c5aa37c3` ("stamp chunk digests into client.js").
- Scenario: `303f1dda` (02:40, the panel-wide rule) changed only `ui/client.asks.js` and not `ui/client.js`. The `c5aa37c3` commit message says DSH gives a package's chunks a `?rev=` taken from the stat of **client.js alone**, and serves them with immutable caching. A browser that had already loaded fishball-ui therefore kept the chunk from `8b355e44` or `5afefcc4`. That chunk's rule is per card: `if (card.questions.length === 1) sendCard(...)` (`8b355e44` line 778). Fishball usually files one-question cards. With several such cards in the pile, every Confirm posts at once. Core queues each one as a `followup`, and while Fishball is busy that shows up as a "queued" message in DSH's own queue dock. This is exactly **B1** ("sent right away, just queued").
- Cause: the rev bug. The stamp was added only at `c5aa37c3` (06:05), after `303f1dda`.
- Fix: none needed in the code now that the stamp exists. To confirm, check the `?rev=` of `client.asks.js` in staging's devtools Network tab, or ask whether a hard reload changes the behaviour. Any future WT change must also refresh the stamp in `ui/client.js`. WT does this (`a0a390038a616e24`); keep it in the commit.

### C2. HEAD's "one pending question sends at once" counts only batched rows, so a pile with several rows still sends at once — CONFIRMED (code and test table) — B1
- Where: `HEAD:client.asks.js:788`: `if (rows.filter(({ card: other }) => isBatched(other)).length === ASKS_UI.singleQuestion) { void sendCard(...) }`. The test table `question-cards.test.mjs:1388` (`'1 own row beside a permission'` → at once) and the header at lines 18–25.
- Scenario: the pile holds one Fishball question, a permission row and a plan review. The badge shows 3, so the user sees "several waiting". Confirm on the question posts immediately. If Fishball is mid-turn, core's `deliver` → `live.followup` puts it in DSH's queue dock, so it looks "sent right away, just queued".
- Cause: `isBatched` excludes permissions and plan reviews (`HEAD:541`), so they never hold the send back.
- Fix (target behaviour): drop the single-question shortcut. Mark first, then send when no unmarked batched row is left. WT does this (`WT:813-818`). The result is the same for a lone question (it sends immediately because nothing else is unmarked), but the code no longer has a separate "send at once" path. Update the header comment, DESIGN.md "Answer in the pile" and ASK-PANEL-BVA-01. Whether a permission or plan row should hold the Fishball send is a user decision (see D1).

## High

### H1. An auto-send refusal is invisible unless a row of the refused card happens to be expanded — CONFIRMED (code reading) — B2/B3 symptom
- Where: `HEAD:690-693` (`refused = fromBottom ? null : lastRefusal`), `HEAD:745` (`expanded && refused !== null`), `HEAD:677-680` (`CardRefusal` shows only `fromBottom`), `HEAD:831` (only for `markedCards`). In WT: `WT:721`, `WT:773`, `WT:704`, `WT:857`.
- Scenario: cards A and B are open and the user marks the last row of B. `sendAll(false)` posts A and B. If A is refused (409 `expired` or `already-settled`, 503, or a network error with status 0), A's refusal lives under A's press key with `fromBottom:false`. The expanded row is still B's, so nothing is shown anywhere. The footer's `CardRefusal` ignores non-bottom refusals. A's marks stay unsent, and the user sees "only the first or some cards arrived" with no error. In WT the same happens when the last row marked is a managed row and the own `{cards}` request is refused: the error sits under `ownSendKey`, which no expanded row reads.
- Cause: the refusal display assumes the refused card is the expanded one. That was true for per-card auto-send, but not since the send became panel-wide.
- Fix: record panel-wide sends like bottom sends. Pass `fromBottom=true`, or rename it to `shownInFooter`, from `answerRow`'s final send, so every refusal of a multi-request send appears beside the footer. Alternatively, also show a refused send's error on the panel heading. Add a test: auto-send of two requests, one refused, the refusal text visible without expanding anything.

### H2. WT all-or-nothing `{cards}` send combined with exact-match retry can lock every card behind `already-settled` — CONFIRMED by reading WT core with the WT client (a core/client interaction)
- Where: `WT:client.asks.js:692-701` (`sendMarks` always sends every own card's current unsent marks); WT `questions.js` `answer` / `retryOf` (claims are written per card before `deliver`, and a retry must match the same cards in the same order with the same answers).
- Scenario: send S1 = {A, B}. Core writes both outboxes (claims), then `deliver` throws (`flush` returns false, or `followup` throws). The route answers 409 `operation-failed`. `answeredIds` is not updated, so A and B stay pending in the frame, and the client keeps their marks unsent (correct). The user now marks C, a new card, or edits or undoes one of A's answers, and the auto-send or footer sends S2 = {A, B, C}. `retryOf` fails (`cards` differ), and `claimedAgain(A)` is true, so the **whole send is refused `already-settled`**. Every later send that includes A or B is refused the same way. Nothing reaches Fishball until a core restart runs `recover`, and the pile shows rows that can never be sent. HEAD has the same trap per card, but it was narrower: only the same card's set had to change.
- Cause: the client cannot reproduce the queued reply exactly, and core treats a non-identical repeat of a claimed question as a fresh, conflicting answer.
- Fix (core, the lead's side): on a refused delivery, release the claim, or treat the questions as answered with a queued outbox (they then leave the pile and `recover` delivers them). Alternatively, let a send that covers the claimed questions supersede the queued reply. Client-side mitigation: after an `already-settled` refusal, drop the marks of the questions named in the refusal, or reload the frame, rather than re-sending them forever. Add a test for a refused deliver followed by a different send.

### H3. A live frame that briefly lists no own question cards erases every mark — SUSPECTED — B2 ("confirmed answers never reach Fishball")
- Where: `HEAD:853-855` and `WT:880` (`marks.keep(cards…)` on every live frame); `markStore.keep` `HEAD:620-626`. Core side: `questions.list()` returns nothing while `!ownsSession(sessionId)` (`session.js:730`, `sessionId` unset until `readRecord` / adoption, and `closed`).
- Scenario: the user confirms two of four rows (marks only). Core's row reloads or the manager session is replaced, the page stream reconnects, and its first frame comes while `ownsSession` is false: `cards: []` and health `live`. `keep([])` writes `{}` to sessionStorage. When the cards come back in the next frame the marks are gone. The pile looks unanswered, the footer is disabled, and the user's confirmations never reach Fishball.
- Cause: `keep` treats "absent from this frame" as "settled". Its guard (`NO_FRAME`, live health) covers only the very first frame, not a frame from a manager that is not ready yet.
- Fix: prune a card's marks only when the frame positively shows it is gone. For example, prune only for cards whose `managerSessionId` equals the frame's and only once `managerSessionId` is non-null. Or keep marks of cards missing from the frame for a grace period, or until a frame with the same `managerSessionId` omits them. At least skip `keep` when `frame.managerSessionId == null`. To confirm, add a test: marks, then a live frame `{managerSessionId:null, cards:[]}`, then the original frame again; the marks should survive.

## Medium

### M1. The footer posts managed cards' partial answers that core only collects; the rows then vanish as if sent — CONFIRMED (code reading) — part of B2
- Where: `HEAD:777` and `HEAD:796` (`sendAll(true)` includes managed cards); `WT:700`. Core: `index.js:243-258` (`commitManaged` with `next.length < questions.length` → `store.collect`, returns OK), and `store.js:104` (`cardOf` lists only `pendingQuestionsOf`).
- Scenario: a managed card has three questions and the user confirms one and presses "Send answered questions". The POST answers 200, the mark is flagged sent, and the next frame drops the row, so it looks delivered. The managed session receives nothing until the other two rows are answered. If core later gets a refusal that is not in `keepsCollected`, all three rows come back unanswered. The user cannot tell "sent" from "parked at core".
- Fix: decide the semantics (see D2). Either the footer sends only Fishball's own cards, and managed rows wait until their card is complete, or a collected-but-not-sent row stays visible with an "answered, waiting for the rest" state. At minimum, document that the footer's managed sends only park the answers at core.

### M2. WT: one `ownSendKey` shares refusal state across cards and sends, so old errors reappear on new cards — CONFIRMED (code reading)
- Where: `WT:66-72` (`ownSendKey`), `WT:555` (`sendKeyOf`), `WT:715-721` (every own row reads that key), `WT:857` (`SendRefusal` for every key in `sendKeys`, not only keys that have unsent marks).
- Scenario: a bottom send of card A is refused, and the footer shows "Fishball refused that". Fishball then withdraws A, or A is answered elsewhere, and later files card D. `pressStore` still holds `{refused, fromBottom:true}` for `ownSendKey`, so the stale error shows beside the footer, and on D's expanded row when it was not a bottom send, until the next own send runs.
- Cause: `pressStore` state never expires, and the key is no longer scoped to the cards it answered.
- Fix: clear the shared key's refusal when the set of own cards it covered leaves the frame. Or key the press by the sorted cardIds of the send and render the refusal while any of those cards is still open. Or show `SendRefusal` only while `markedCards` has an own card (HEAD's behaviour).

### M3. HEAD: several concurrent POSTs per completion, one Fishball message each — CONFIRMED (by design in HEAD) — B3 context
- Where: `HEAD:777` (`for (const card of batched) void sendCard(...)` without awaiting) and `HEAD:671-674`.
- On the client, the concurrent sends are safe. Each card has its own press key (`HEAD:543`), `marks.sent` reads the latest `marks` synchronously (`HEAD:615-618`), so no update is lost, and a frame between two responses keeps the still-pending card's marks (`keep` → `of(card)` keeps unsent marks of questions still listed). **I found no client path in HEAD that drops the second card's request or marks.** The likely losses are downstream: N separate `followup`s, the 2nd..Nth queued in DSH's `nextTurn` while the first wakes Fishball. Such a queued followup is lost if the turn is stopped or the agent disposed (`events/delivery.js:23-26`), and core has already set `answeredIds`, so the rows leave the pile and the loss is silent. Or the model acts only on the first message. That is core's or DSH's domain (the lead's `zz-repro` scratch covers it). WT's single `{cards}` request removes the N-message fan-out for own cards.

### M4. WT/HEAD: `post` returns false silently when its key is already sending — CONFIRMED (code reading)
- Where: `HEAD:664`, `WT:681` (`if (presses.get(key).sending) return false`).
- Scenario (WT): an own `{cards}` send is in flight, and the user marks the last row of a managed card. `sendMarks(batched)` builds an own request for any own marks that are still unsent, for example those of a card that arrived during the flight and was marked earlier. That `post` is dropped with no refusal, the marks stay unsent, and nothing schedules a retry; the user has to notice and press the footer. Own rows are locked while `ownSendKey` sends, which narrows this case, but marks made before the flight on a newly arrived card can still be in this position.
- Fix: when a send for a key is in flight, queue a follow-up send for that key to run when it settles, or re-check `unmarkedRows()` and resend once the in-flight press settles.

### M5. The cached frame may be shown as `live` after the page stream was closed and reopened — SUSPECTED, Low/Medium
- Where: `ui/client.js:297-327` (`topicStream` keeps `snapshot` across unsubscribe), `client.js:256-261` (`reopen` reports `stale` only when `health === closed`).
- Scenario: every reader leaves (the user switches away and the strip is unmounted too), so the EventSource closes. When the user comes back the old frame is drawn with `health: live`. Rows settled meanwhile are clickable, and `keep` prunes against an outdated frame. Confirm then gets 409 `expired`, which ties back to H1.
- Fix: when a source is reopened after `close()`, mark topic snapshots `stale` until their first frame.

## Low

### L1. WT Undo: focus is lost and the draft keeps the undone values — CONFIRMED (code reading)
- `WT:507`: Undo renders only while `mark && !locked`. Pressing it removes the button, so focus drops to `body`. The draft (`useState` initialiser, `WT:495`) still holds the undone values, so the row looks answered but is unmarked. Fix: move focus to the row's Confirm button or title after Undo. Decide whether Undo also clears the draft (D4).

### L2. Re-confirming a marked row moves focus away even when nothing changed — CONFIRMED
- `HEAD:786-794`: every Confirm jumps to the first unmarked row. Editing an earlier answer while others are still pending jumps elsewhere. This is acceptable, but should be documented.

### L3. Progress pips count rows of sent marks that are waiting for their frame — CONFIRMED, cosmetic
- `HEAD:749-757`: sent but not yet dropped rows count as done; fine. Sent rows of a managed partial (M1) disappear on the next frame, so the pip total shrinks, which may read as progress going backwards.

### L4. `markStore` holds one global sessionStorage key for every conversation and manager session — Nit
- Marks of an old manager's cards survive until a live frame prunes them (`keep`). This is harmless, but H3 shows the pruning is the risky part.

## Nit

- `HEAD:18-25` and DESIGN.md "Answer in the pile" still describe "one request per card" and "Managed-session question rows follow the same rule (core collects their partial sends…)". WT updates the header; DESIGN.md, README and `contracts/ask-card.d.ts` must follow, including the `{cards}` body.
- `fishball-page/client.js` (`WT:764-781`): the widened `isAnswerEnvelope` accepts `{cards:[{cardId,answers}]}` and the old `{cardId,answers}`. It is correct, uses `lastIndexOf`, and hides only a trailing parseable envelope. Note: if DSH ever joins two queued answer messages into one text, only the last envelope is hidden. WT's one-message send makes that case moot for new answers.
- `WT:66-72`: `ownSendKey` and `cardsField` restate core's `ASK_ROUTE.cardsField`. Keep the "restated" comment in step with core.
- `kit.refusalText` shows `(already-settled)` or `(operation-failed)` codes with "Fishball refused that." That gives the user no action to take in the H2 case.

---

## Needs a user decision

- **D1.** Should a pending permission row or plan review hold back the combined Fishball message? Today neither HEAD nor WT waits for them. WT waits for **managed question rows** too, so an unanswered managed question blocks the Fishball message. The target says "when every pending *Fishball* question is confirmed or skipped". Does that mean only Fishball's own cards, with managed rows sent on their own completion, or every question row in the panel?
- **D2.** Footer and managed partials: should "Send answered questions" park managed partial answers at core (rows vanish, the session receives nothing yet), skip managed cards, or keep their rows visible as "answered, waiting for the rest"? (M1)
- **D3.** All-or-nothing: if one own card in the combined send is refused (for example `expired` because Fishball withdrew it a moment earlier), should the whole message fail (WT today), or should the other cards go through and the refused card's marks be dropped? With all-or-nothing, a single late withdrawal blocks every answer until the user notices the error (H1, H2).
- **D4.** Undo: should it also clear the row's draft, and should it be offered on a sent row while it waits for its frame (today it is hidden)?
- **D5.** When a frame drops a marked question (withdrawn or answered elsewhere), should the user be told that their mark was discarded? Today it disappears silently (`keep`).

## Summary for B1–B3

- **B1**: C1 (an older per-card chunk cached by the rev bug, likely on staging) and C2 (HEAD sends at once whenever only one *batched* row is pending, however many permission or plan rows share the pile). The "just queued" part is core's `followup` landing in DSH's queue dock while Fishball is busy.
- **B2**: M1 (managed partials are only parked at core), H3 (a live frame without own cards wipes marks, suspected), and H1 (a refused send's error is not shown). For own cards alone, HEAD's footer does POST the marks and core accepts subsets. If own-card partials truly never arrive with a visible success, the loss is downstream (M3: a queued `followup` dropped on stop or dispose) or in core.
- **B3**: the client in HEAD sends every card (no lost request or mark found; M3). Silent loss needs one of: a refused 2nd..Nth POST whose error is hidden (H1), or the 2nd..Nth separate `followup`s being lost or ignored downstream (core or DSH; the lead's repro). WT's single `{cards}` message removes the fan-out but adds H2 and M2.
