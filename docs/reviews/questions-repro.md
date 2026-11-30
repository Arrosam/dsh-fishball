# Questions panel: headless repro of B1, B2, B3

Date: 2026-11-30. Branch `questions-merged-send`, HEAD `caa3a0f2` (= `staging`). Line numbers below are **HEAD's**. The worktree now holds the lead's uncommitted rewrite (combined `{cards:[…]}` envelope), so the tests were run both on the working tree and with `--against=HEAD`, which uses the committed source with today's tests.

## Scratch files (left in place; delete or adopt)

- `dsh-fishball/packages/core/tests/manager/zz-repro-scratch.mjs`: server cases `ZZ-REPRO …`. They boot the real manager world through `withWorld`/`boot` from `question-cards.mjs` and post to the real `POST /api/fishball/asks/answer` route.
- `dsh-fishball/packages/core/tests/zz-repro.test.mjs`: the entry for that file. It imports `question-cards.mjs`, so the MGR-QUESTION/QBATCH cases also register. Filter them out with `-- --test-name-pattern=ZZ-REPRO`.
- `dsh-fishball/packages/core/ui/tests/zz-repro-ui.test.mjs`: panel cases `ZZ-UI …`. They use a minimal copy of the `question-cards.test.mjs` page helpers, because importing that file would register all of its cases.

Commands, from the worktree root:
```
node scripts/test.mjs fishball-core --file=zz-repro [--against=HEAD] -- --test-name-pattern=ZZ-REPRO
node scripts/test.mjs fishball-ui   --file=zz-repro-ui [--against=HEAD | --against=f6cabf85]
```
Note: `envelopeOf`/`uniqueCardIds` in the server scratch file read the old `{cardId, answers}` envelope. On the lead's new `{cards:[…]}` envelope they need a small change (seen while the lead was editing: `admitted: [null]`).

## Results

### Server (fishball-core, HEAD source): 13/13 pass, every answer admitted
| Case | Result |
|---|---|
| 2 cards and 3 cards, manager **idle**, POSTs **sequential** and **concurrent** (`Promise.all`, as `sendAll` fires them) | every POST 200 `{ok:true}`; every card admitted as its own user message; the model saw every card; panel empty |
| Same sets with the manager **mid-turn** (held model request) | every POST 200; the replies wait in `inbox.nextTurn` (2 or 3); once the turn completes, all are admitted and modeled (N+1 requests) |
| Staggered: A answered while idle (wakes a turn), B answered while that turn runs | both admitted |
| **Partial** (B2): 1 of 2 questions of card A plus 1 of 2 of card C, idle and running | both admitted; the unanswered questions stay pending |
| **parked user-stop**: A wakes a turn, B is queued behind it, then the user stops (`cancel({kind:'user'},{keepInbox:true})`, which is what DSH's Stop does) | **only A admitted. B stays in `inbox.nextTurn`, the agent is idle and no turn starts. The panel already shows 0 open cards.** |
| **parked model-error**: same, but A's turn ends with a provider error | **same: only A admitted; B parked; panel empty** |

### Panel (fishball-ui)
| Case | HEAD chunk (`303f1dda` logic) | Pre-panel chunk `f6cabf85` (per-card logic) |
|---|---|---|
| B1: three one-question cards, Confirm on the first | no POST; row marked `answered`. Confirming all three gives 3 POSTs (A, B, C) | **POST at once** `{cardId:A, answers:[a1]}`; no mark |
| B3: 2 or 3 own cards, all answered | one POST per card (2 or 3), each with all of its answers | same |
| B3: POSTs held (deferred); frame dropping A before A's response; frame after | both POSTs issued; none dropped or re-sent; nothing locked wrongly | same |
| B2: footer after 1 of 3 marks (own only; own + managed row + permission row) | footer enabled; 1 POST, only the marked answer | same |
| B2: own mark + managed mark, footer | 2 POSTs: `{cardId:A,…}` and `{handle,…}` | same |

At `5afefcc4` (before the "Confirm" label) the scratch cases cannot find the button; that is expected.

## B1: "Confirm sends right away, just queued"

- **Reproduces** with the pre-panel-wide chunk. Confirm on a card with one pending question POSTs at once: `f6cabf85` `client.asks.js:778` (`card.questions.length === ASKS_UI.singleQuestion`). Fishball usually files one `ask_user` per question, so in a pile of several one-question cards every Confirm sends immediately. HEAD's chunk does **not** do this. It sends at once only when the whole panel has one question row (HEAD `client.asks.js:788`), so with several rows it only marks.
- **Why staging can still run the old logic:** `303f1dda` (02:40) changed only `ui/client.asks.js`, not `ui/client.js`. DSH gives every chunk the `rev` of `client.js`'s stat, with immutable caching (`c5aa37c3` commit message). So a browser that already had the chunk kept the old one until `c5aa37c3` (06:05) stamped chunk digests into `client.js`. A staging build or tab from between 02:40 and 06:05, or one not hard-reloaded, behaves exactly like B1. This is a strong hypothesis, not proven: I did not open staging.
- **"Just queued":** a reply POSTed while the manager is running goes through `live.followup(…)` (HEAD `questions.js:122`) into DSH's `inbox.nextTurn`. DSH's own queue dock shows it as queued. The scratch "running" cases show the queued entries (`nextTurn: 2/3`).
- Even on HEAD's logic, every Confirm still causes one immediate POST per card at the end, never one combined message, so the target behaviour needs the lead's change anyway.

## B3: "only the FIRST card's answers reach Fishball"

- **Not reproduced on the normal path.** The panel issues one POST per card (`sendAll`, HEAD `client.asks.js:777`), and the server admits each one, idle or busy, concurrent or sequential, for 2 or 3 cards.
- **Reproduced (root-cause candidate): replies parked behind an interrupted turn.**
  1. The first reply wakes the idle manager. Every later reply arrives while that turn runs and is enqueued with `live.followup` on a **busy** agent (HEAD `questions.js:122`).
  2. If that turn does not complete normally (the user presses Stop, the provider errors, or the turn is blocked or aborted), DSH keeps the queued messages in `inbox.nextTurn` but **does not start a turn for them** (spike S34: "No turn starts. The message stays parked in inbox.nextTurn until the next wake"). Core does nothing more on idle: `deliver()` has no idle or turn-end follow-up, and `recover()` runs only once at app ready (HEAD `src/main/index.js:227`).
  3. At the same time the panel has already dropped those questions. `deliver()` writes `answeredIds` as soon as the reply is **enqueued**, not admitted (HEAD `questions.js:129-132`), and `list()` hides answered ids (HEAD `questions.js:202`). The user sees them as sent, yet Fishball only ever sees card A. The answers stay in the outbox until the next app start or an unrelated wake.
  4. Core already documents this hazard and avoids it everywhere else. `events/delivery.js:23-26` says "a `followup` queued on a busy agent is lost when the user then stops cleanly … and a restored pending input never wakes by itself". That is why events and reminders hand over only inside `runMaintenance` (`events/handover.js:35-42,125-131`). Question replies are the one path that calls `followup` on a busy agent.
- Remaining hypotheses for staging (not reproduced headlessly):
  - (a) The real Fishball turn woken by card A ends "blocked" or by a hook, for example on its own `ask_user`/message flow. That ends the same way as Stop or error.
  - (b) The stale chunk from B1 sent A alone at once (one-question card), so A's turn was running when B and C were sent, which is exactly the parked setup.

## B2: footer "Send answered questions" with only some confirmed sends nothing

- **Not reproduced.** In every variant (own only; beside a managed row and a permission row; own + managed marks) the footer is enabled after one mark and POSTs exactly the marked answers, one POST per card (HEAD `client.asks.js:796` → `sendAll` → `sendCard` `:671`). The server accepts a partial set and admits it, idle or busy.
- **Most likely the same mechanism as B3.** A footer press while the manager is running enqueues the reply (`followup` on a busy agent) and removes the rows at once (`answeredIds` written on enqueue). If that turn is then stopped or errors, the reply is parked and "never reaches Fishball". The scratch "parked" cases show this for any reply, partial ones included.
- Weaker hypotheses: the user read the DSH queue-dock entry (not a chat bubble) as "nothing sent"; or the stale chunk differed. `f6cabf85`'s footer behaves the same in the harness, so the chunk alone does not explain B2.

## What the fix should cover (for the lead)

1. The client sends one combined POST (target behaviour). This also removes the "first POST wakes, the rest queue behind it" pattern for Fishball's own cards.
2. On the server, do not call `followup` on a busy manager for question replies. Either hand the reply over in `runMaintenance` at true idle (as `events/handover.js` does), or re-wake parked replies on idle or turn end. Otherwise a single combined message is still parked if the user stops the running turn.
3. Consider keeping questions visible, or marked "queued", until the `user/message` admission, instead of hiding them on enqueue (HEAD `questions.js:129-132`). Then a parked reply is not invisible.
4. On staging, after deploy, make sure the browser loads a `client.js` whose stamp includes the new `client.asks.js` (`c5aa37c3` mechanism), or B1 can come back from cache.
