# Review and rework: Fishball question cards ("Waiting for you" panel)

Branch `questions-merged-send` (from local `staging` `caa3a0f2`), 2026-11-30. The user rejected batch 1 of this
feature in manual acceptance; this is the rework. Detailed reviewer reports, kept as written:
[server](questions-review-server.md), [client](questions-review-client.md), [headless repro](questions-repro.md),
[dev-1 live check](live-check-dev-1.md), [DSH queue probe](dsh-queue-probe.md). Line numbers below are staging's (`git show caa3a0f2:<path>`).

**Round 2 (the user's decisions, 2026-11-30):** see "User decisions applied" at the end; the delivery
section below was rewritten to them (no holding by core; answers are ordinary user messages).

## Root causes of the three reports

| Report | Cause (staging) | Evidence |
|---|---|---|
| B3 "only the first card's answers reach Fishball" | `questions.js:121-123` queued every reply with `live.followup` even while Fishball was running a turn. The panel sends one request per card at once, so card A woke a turn and B, C… were queued behind it. DSH starts the next queued turn only when a turn ends normally: after a Stop or a model error the rest stayed in `inbox.nextTurn` for good (nothing re-woke them until the next app start), while `:128-133` had already marked them answered, so the panel showed them as sent. | repro scratch cases "parked user-stop / model-error" (HEAD); server review C1, H1 |
| B2 "Send answered questions with some answered sends nothing" | Same path: a footer send while Fishball was busy was queued and stranded the same way, and its rows had left the panel. Contributing: a managed card's partial answers are only *collected* by core (`asks/index.js:255-258`) and nothing reaches that session until the call is complete, yet its rows vanish. | server review C1, M3; client review M1 |
| B1 "Confirm sends right away, just queued" | (a) staging's rule "the panel's only pending *question row* sends at once" (`client.asks.js:788`) ignored permission and plan rows, so one question beside them sent on Confirm; (b) very likely: browsers kept the older per-card chunk (`card.questions.length === 1` sends at once; Fishball usually files one-question cards), because DSH revisions `client.asks.js` by `client.js` alone and `303f1dda` changed only the chunk (the stamp fix `c5aa37c3` came later). Queued behind a running turn, the message showed as "queued". | client review C1, C2; repro (`--against=f6cabf85`) |

On an idle Fishball, staging delivered every card (baseline live check on dev-1, generation 38).

## What changed (behaviour)

- **Confirm / Skip only mark** (shown on the row, editable; new **Undo** / 撤销 removes the mark, keeps the draft, focus to Confirm). No POST while any own question row is unmarked.
- **One message:** once every own Fishball question in the panel is marked, the panel sends ONE request `{cards:[{cardId, answers}]}` for all own cards; core queues ONE user message: a readable line per question, then the envelope `{cards:[{cardId, answers}]}` (cards in send order, answers in question order). The footer "Send answered questions" sends what is marked the same way; the rest stay pending.
- **All or nothing** on the server: any refused card refuses the whole send and claims nothing. The legacy body `{cardId, answers}` is a one-card send. An exact repeat is accepted and adds nothing.
- **Delivery = an ordinary user message** (decision 4): each send is steered into Fishball exactly as the composer steers a message: idle, it starts a turn; busy, DSH reads it at the running turn's next step. No holding by core and no special panel state. DSH's own queue keeps it through a Stop or a model error (it arrives with whatever next wakes Fishball; probe cases 3, 4, 7b). One combined message per send also removes staging's "first card wakes a turn, the rest queue behind it" pattern.
- **Undelivered answers come back** (decisions 1 and 5): when DSH did not deliver a send (removed from its queue, by the user or by DSH's shutdown; the turn that took it ended before the model read it; at a start, one the log never admitted, since a restart empties DSH's queue, probe case 6), its questions return to the pile with the user's answers, still marked (`returnedAnswers` on the card), so one press of the footer sends them again, and a Fishball notice announces them again. If DSH refuses the steer itself, the POST is refused and nothing is claimed.
- **Managed rows / permissions:** permission and plan-review rows act at once; managed question rows POST per handle to their session when every question row in the panel is marked. The footer (decision 2, option B) also sends a managed card with some rows marked: its unmarked questions are answered "not answered yet — ask again later", because the session's `ask_user_question` call ends only with an answer for every question (connector `checkAnswer`, `domain/questions.js`), so the answered ones reach the session now. An unmarked managed row does not hold back the Fishball message.
- **Clear all-or-nothing error** (decision 3): a refused combined send shows one alert beside the footer, "Nothing was sent: Fishball refused these answers as a whole. Your answers are kept; check the rows and send again." (zh too), followed by the reason.
- **Panel robustness:** refusals of any batched send show once beside the footer (staging hid an automatic send's refusal unless the refused card's row was open); a live frame with no manager (core not ready) no longer erases the stored marks; the shared press key shows a refusal only while its marks are unsent.
- **Texts:** `ask_user` description and the persona now say one message per send covering every answered card, grouped by cardId with question ids (no "one message per cardId"); the "You are Claude Code" opening line is untouched. DESIGN.md, core README, contracts README and `ask-card.d.ts` updated. fishball-page hides both the new and the old envelope in the chat bubble.
- Persistence choice: marks stay in **sessionStorage** (same tab: re-render, new cards, reload all keep them; a new tab starts clean), unchanged from staging.

## Findings, by severity, and status

| Sev | Finding | Where (staging) | Status |
|---|---|---|---|
| Critical | Reply queued on a busy manager stranded by Stop / error (B3, B2) | `src/asks/questions.js:121-123` | **Fixed (round 2)**: one combined message per send, steered like a user message. DSH's queue keeps a steered message through Stop/error (probe); staging used `followup` per card, so the 2nd..Nth waited in `nextTurn` with their questions already off the pile. Residual DSH behaviour (not ours to change): after a Stop the waiting message arrives only with the next wake |
| Critical | Older per-card chunk cached by the rev rule (B1) | `ui/client.asks.js` vs `ui/client.js` stamp | **Mitigated**: stamp refreshed in this commit (`node scripts/client-stamps.mjs`) |
| Critical | "One pending question sends at once" ignored permission/plan rows (B1) | `ui/client.asks.js:788` | **Fixed**: always mark; send by group |
| High | Questions left the pile when queued, not admitted; a stuck reply was invisible and changed answers refused | `questions.js:128-133`, `:154` | **Fixed** for every loss path that is observable (give-back); held replies are off the pile by design (decision D4) |
| High | A reply left the inbox unadmitted was never re-sent (per-agent `attempts`) | `questions.js:109-124` | **Fixed** (claim outcome decides; `attempts` removed) |
| High | Automatic send's refusal invisible unless the refused card was open | `client.asks.js:690-693, 745, 677-680` | **Fixed**: shown beside the footer |
| High | A live frame without a manager erases every mark | `client.asks.js:853-855` | **Fixed** (no pruning while `managerSessionId` is null) |
| High (rework) | Handed reply lost with no event wedges every later send (W1) | rework | **Gone (round 2)**: no hand-over queue remains; a removed message gives its answers back (DT-03) |
| Medium | Failed enqueue left questions claimed (changed answers refused until restart) | `questions.js:161-164` | **Fixed**: a refused steer releases the claim and the POST is refused (DT-06) |
| Medium | Restart order of held sends was table-key order (W3) | rework | **Gone (round 2)**: nothing is re-delivered after a restart; unadmitted sends come back to the pile, marked (ST-03, ST-05) |
| Medium | Managed partial sends are only collected; rows vanish | `asks/index.js:255-258` | **Fixed (decision 2, B)**: the footer completes the call with "not answered yet — ask again later" for unmarked questions |
| Medium | Shared own-send key kept an old refusal beside new cards | rework | **Fixed** |
| Medium | `post` silently drops a send while the same key is in flight | `client.asks.js:664` | Open (narrow: own rows are locked during an own send; the footer stays usable) |
| Medium | Dedupe reads the session log (`snapshotEvents`) | `questions.js` `admitted` | Open (kept: needed for restart recovery; documented crash window) |
| Low | Released questions come back without the user's marks (W2) | rework | **Fixed (decision 1)**: they come back marked with the earlier answers |
| Low | A released card is announced again (notices prune `seen` to open cards) | `notices.js:106` | **Kept by decision 5**: each return is announced once (keyed by `returnedAt`); NOTICE-ST-05 |
| Low | Per-card writes are not atomic across cards (crash between writes) | rework | Accepted, commented: later cards stay pending |
| Low | Undo lost focus | rework | **Fixed** (focus to Confirm, or Skip after an undone Skip); tests ST-01, ST-01b |
| Major (final review) | A held reply of an earlier manager session stood in front of every later send | rework | **Fixed** (oldest reply of the owned session); test DT-04 |
| Major (final review) | A reply admitted before the watcher ran was completed without flushing the log | rework | **Fixed** (flush first, as the watcher does) |
| Minor (final review) | Stored reply `cards` / `queuedAt` not validated | rework | **Fixed** (own card required; integer stamp) |
| Minor (final review) | A question withdrawn while its reply was waiting returns to the pile if that reply is given back | rework | **Open** (narrow: Fishball withdrew a question it was told was answered, and DSH then lost the message; the question comes back answerable) |
| Major (review 2) | A queued answer edited in DSH's queue (same id) was given back and also delivered | round 2 | **Fixed**: no give-back while DSH still holds or admitted it; DT-07 |
| Major (review 2) | Recovery could give back a send made in the new process | round 2 | **Fixed**: recovery only handles replies stored by an earlier process; DT-08 |
| Major (review 2) | A failed flush after DSH accepted the steer showed "Nothing was sent" or gave the answers back | round 2 | **Fixed**: only a refused steer refuses the send; DT-09 |
| Minor (review 2) | A refused re-send lost the stored returned answers; malformed `returnedAnswers` passed validation; the adopted-returns list only grew | round 2 | **Fixed**; DT-10 |
| Minor (review 2) | Recovery does nothing if the manager is not live at that moment (its questions stay off the pile until the next start) | round 2 | **Open, accepted** (core activates the manager at start; no retry loop added) |
| Nit | Docs said one request / one message per card | DESIGN, READMEs, contracts | **Fixed** |

## User decisions applied (2026-11-30)

| # | Decision | Implemented |
|---|---|---|
| D1 | Undelivered answers come back pre-filled and marked | `returnedAnswers` on the card; the panel adopts them as marks once per return; one footer press re-sends |
| D2 | Footer partial send reaches managed sessions now (option B) | unmarked managed questions answered "not answered yet — ask again later" |
| D3 | One refused card fails the whole batch, with a clear error | unchanged all-or-nothing; explicit "Nothing was sent…" alert |
| D4 | Busy answers use the normal message path | steered like the composer; core's holding mechanism removed |
| D5 | Notice when questions come back | announced again once per return |

Live check: **not run this round** (the dev-1 Fishball pane loads unreliably after a reinstall, and the
browser tool's screenshots cannot be saved from this harness); the integration acceptance covers it.
The round-1 live check (before these decisions) is in [live-check-dev-1.md](live-check-dev-1.md).

## Decisions asked in round 1 (now answered above)

- **D1.** When a send does not reach Fishball (user Stop of that turn, or two failures), should its questions come back **blank** (now), **pre-marked with the earlier answers**, or **stay claimed and be delivered later** (what DESIGN said before)?
- **D2.** Managed-session question rows: the footer (and the panel-wide send) still posts a managed card's partial answers, which core only collects until the call is complete, and the rows disappear. Keep, keep the rows visible as "answered, waiting for the rest", or let the footer skip managed cards?
- **D3.** All or nothing: if one own card in the combined send is refused (e.g. Fishball withdrew it a moment earlier), the whole send fails and the footer shows the refusal; the marks stay. Should the other cards go through instead?
- **D4.** While a send is held (Fishball busy), its questions are off the pile. Show them as "sent, waiting for Fishball" instead?
- **D5.** A card whose questions come back after a failed delivery is announced again (Fishball notice). Keep (the user must act again) or suppress?
- **D6.** Should an unmarked managed question row hold back the combined Fishball message? Now it does not (the requirement named only Fishball's own questions); managed rows still wait for the whole panel, as on staging.
