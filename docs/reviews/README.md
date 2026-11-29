# Review and rework: Fishball question cards ("Waiting for you" panel)

Branch `questions-merged-send` (from local `staging` `caa3a0f2`), 2026-11-30. The user rejected batch 1 of this
feature in manual acceptance; this is the rework. Detailed reviewer reports, kept as written:
[server](questions-review-server.md), [client](questions-review-client.md), [headless repro](questions-repro.md),
[dev-1 live check](live-check-dev-1.md). Line numbers below are staging's (`git show caa3a0f2:<path>`).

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
- **Delivery only at true idle** (the actual B2/B3 fix): replies are held in core (durably, in the cards' outboxes) and handed to the manager through the same hand-over the events and reminders use (`events/handover.js`), one send per turn, in send order (also after a restart). User Stop of the turn that claimed it before the model saw it (or removing it from the queue) gives its questions back to the pile; another failure (error, owner teardown, a hand-over that vanished, a replaced agent) hands it over once more, and a second failure gives them back.
- **Managed rows / permissions** (kept as before, documented): permission and plan-review rows act at once; managed question rows still POST per handle to their session, when every question row in the panel is marked or from the footer. An unmarked managed row does not hold back the Fishball message.
- **Panel robustness:** refusals of any batched send show once beside the footer (staging hid an automatic send's refusal unless the refused card's row was open); a live frame with no manager (core not ready) no longer erases the stored marks; the shared press key shows a refusal only while its marks are unsent.
- **Texts:** `ask_user` description and the persona now say one message per send covering every answered card, grouped by cardId with question ids (no "one message per cardId"); the "You are Claude Code" opening line is untouched. DESIGN.md, core README, contracts README and `ask-card.d.ts` updated. fishball-page hides both the new and the old envelope in the chat bubble.
- Persistence choice: marks stay in **sessionStorage** (same tab: re-render, new cards, reload all keep them; a new tab starts clean), unchanged from staging.

## Findings, by severity, and status

| Sev | Finding | Where (staging) | Status |
|---|---|---|---|
| Critical | Reply queued on a busy manager is stranded by Stop / error (B3, B2) | `src/asks/questions.js:121-123` | **Fixed**: held, handed over at true idle (`questions.js` drive/handOverNext; `events/handover.js` now awaits `followup`) |
| Critical | Older per-card chunk cached by the rev rule (B1) | `ui/client.asks.js` vs `ui/client.js` stamp | **Mitigated**: stamp refreshed in this commit (`node scripts/client-stamps.mjs`) |
| Critical | "One pending question sends at once" ignored permission/plan rows (B1) | `ui/client.asks.js:788` | **Fixed**: always mark; send by group |
| High | Questions left the pile when queued, not admitted; a stuck reply was invisible and changed answers refused | `questions.js:128-133`, `:154` | **Fixed** for every loss path that is observable (give-back); held replies are off the pile by design (decision D4) |
| High | A reply left the inbox unadmitted was never re-sent (per-agent `attempts`) | `questions.js:109-124` | **Fixed** (claim outcome decides; `attempts` removed) |
| High | Automatic send's refusal invisible unless the refused card was open | `client.asks.js:690-693, 745, 677-680` | **Fixed**: shown beside the footer |
| High | A live frame without a manager erases every mark | `client.asks.js:853-855` | **Fixed** (no pruning while `managerSessionId` is null) |
| High (rework) | Handed reply lost with no event wedges every later send (W1) | rework | **Fixed** (`abandoned()` re-hands it); test MGR-MERGED DT-03 |
| Medium | Failed enqueue left questions claimed (changed answers refused until restart) | `questions.js:161-164` | **Fixed**: refused hand-over releases the claim and the POST is refused |
| Medium | Restart order of held sends was table-key order (W3) | rework | **Fixed** (`queuedAt`); test ST-05 |
| Medium | Managed partial sends are only collected; rows vanish | `asks/index.js:255-258` | **Open – needs decision D2** |
| Medium | Shared own-send key kept an old refusal beside new cards | rework | **Fixed** |
| Medium | `post` silently drops a send while the same key is in flight | `client.asks.js:664` | Open (narrow: own rows are locked during an own send; the footer stays usable) |
| Medium | Dedupe reads the session log (`snapshotEvents`) | `questions.js` `admitted` | Open (kept: needed for restart recovery; documented crash window) |
| Low | Released questions come back without the user's marks (W2) | rework | **Open – decision D1** |
| Low | A released card is announced again (notices prune `seen` to open cards) | `notices.js:106` | **Open – decision D5** |
| Low | Per-card writes are not atomic across cards (crash between writes) | rework | Accepted, commented: later cards stay pending |
| Low | Undo lost focus | rework | **Fixed** (focus to Confirm, or Skip after an undone Skip); tests ST-01, ST-01b |
| Major (final review) | A held reply of an earlier manager session stood in front of every later send | rework | **Fixed** (oldest reply of the owned session); test DT-04 |
| Major (final review) | A reply admitted before the watcher ran was completed without flushing the log | rework | **Fixed** (flush first, as the watcher does) |
| Minor (final review) | Stored reply `cards` / `queuedAt` not validated | rework | **Fixed** (own card required; integer stamp) |
| Minor (final review) | A question withdrawn while its reply was held returns to the pile if that reply is given back | rework | **Open – part of decision D1** |
| Nit | Docs said one request / one message per card | DESIGN, READMEs, contracts | **Fixed** |

## Needs a user decision

- **D1.** When a send does not reach Fishball (user Stop of that turn, or two failures), should its questions come back **blank** (now), **pre-marked with the earlier answers**, or **stay claimed and be delivered later** (what DESIGN said before)?
- **D2.** Managed-session question rows: the footer (and the panel-wide send) still posts a managed card's partial answers, which core only collects until the call is complete, and the rows disappear. Keep, keep the rows visible as "answered, waiting for the rest", or let the footer skip managed cards?
- **D3.** All or nothing: if one own card in the combined send is refused (e.g. Fishball withdrew it a moment earlier), the whole send fails and the footer shows the refusal; the marks stay. Should the other cards go through instead?
- **D4.** While a send is held (Fishball busy), its questions are off the pile. Show them as "sent, waiting for Fishball" instead?
- **D5.** A card whose questions come back after a failed delivery is announced again (Fishball notice). Keep (the user must act again) or suppress?
- **D6.** Should an unmarked managed question row hold back the combined Fishball message? Now it does not (the requirement named only Fishball's own questions); managed rows still wait for the whole panel, as on staging.
