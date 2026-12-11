# Asks: Use Cases and derived cases

## NO-DIRECT-TO-USER part 2 (the user, 2026-11-30, final)

"Do not allow cards to go directly to the user. Managed sessions' questions can only go to Fishball. Only
Fishball may ask the user. Delete ALL code for managed sessions asking the user directly." Requirement R2:
the Waiting-for-you feed (page stream topic `asks`, GET /api/fishball/asks/events frames
`{managerSessionId, cards}`) lists only Fishball's own question cards (kind `question`), oldest first; a
polled permission offer or a `permission-escalated` notice never adds a card or row; POST
/api/fishball/asks/answer takes `{cardId, answers}` only (200 ok, 404 unknown-target, 400 invalid-arguments
or an unreadable body, 409 other refusals), so the removed `{handle, choice, text}` is 400; no
target-namespaced `ask_user`; no escalation at a turn end; notices only for new Fishball question rows.

### ASKQ-UC-01: Fishball's own questions in the feed
- **Main**: Fishball's `ask_user` files a card; the feed lists it (kind question, cardId as handle, the
  manager session, its pending questions, open); `onChange` follows each filing and withdrawal.
- **A1**: `ask_user_withdraw` removes questions; a card with none left leaves the feed; a restart keeps it.

### ASKQ-UC-02: The page follows and answers the cards (routes)
- **Main**: GET events streams `{managerSessionId, cards}` at once and per change; POST answer passes
  `(cardId, answers)` to the question service and maps its answer to a status.
- **E1**: a body without a string cardId (the removed `{handle, choice, text}` too) or an unreadable body → 400
  `invalid-arguments`; an unknown card → 404 `unknown-target`; other refusals → 409.

| Id | Technique | Rows |
| --- | --- | --- |
| ASKQ-EP-01 | EP | the store files are gone; a feed card's fields (no permission field) |
| ASKQ-BVA-01 ×3 | BVA | 0 / 1 / 3 cards → that many, all kind question, oldest first |
| ASKQ-UC-01 | UC | onChange after ask / ask / withdraw; disposer stops it |
| ASKQ-ST-01 | ST | ask (2 questions) → withdraw one → restart → withdraw rest → gone |
| ASKQ-UC-02 ×2 | UC | registration and disposal (the open stream ends); event frames |
| ASKQ-EP-02 ×11 | EP | removed `{handle, choice, text}`, `{handle, choice}`, `{choice}`, `{answers}`, `{cardId: 7}`, `{}`, null, an array, unreadable JSON → 400; unknown cardId → 404; extra fields are not passed on |
| ASKQ-DT-01 ×6 | DT | the service's ok / unknown-target / invalid-arguments / expired / already-settled / operation-failed → 200 / 404 / 400 / 409 / 409 / 409 |
| NOTICE-* | EP, DT, BVA, ST | as notices.mjs's header; the permission and managed-offer rows are gone with the permission cards |

## H3 and B1: high-risk approvals need the user's answer on Fishball's own card (the user, 2026-11-30 / 12-01)

| Id | Technique | Rows |
| --- | --- | --- |
| HR-SHAPE-EP-01 | EP | approve true kept / false dropped; two approve options → "at most one option may have approve: true"; approve on multi_select → multi_select problem; approve not a boolean refused |
| HR-BIND-EP-01 ×10 | EP | request missing → "questions[i].request: required on a question with an approve option"; a string / null / missing, empty, blank or non-string id → "must be {sessionId, requestId}, both non-empty strings"; a request without an approve option → "questions[i].options: needs exactly one option with approve: true"; extra request fields dropped |
| HR-APPROVE-DT-01 ×6 | DT | Approve picked and admitted → approved; not admitted yet / other option / skip / custom text only / given back undelivered → user-approval-not-given |
| HR-APPROVE-BVA-01 ×2 | BVA | only the question whose Approve was picked; unknown card → user-approval-unknown |
| HR-GATE-EP-01 | EP | ON, per tool: no userApproval → required (message); 6 malformed shapes → invalid, checked by the gate before any approval (stand-in cards); unknown card → unknown and declined → not-given (one row); nothing sent |
| HR-GATE-ST-01 | ST | valid → sent once without userApproval, then used; connector refusal / refused or failed before sending → given back (then used); "may have reached the connector" → kept spent. Every answer partition on approval_answer; prompt_answer keeps connector refusal and maybe sent (R3 slimming: the give-back reads only the answer) |
| HR-GATE-EP-02 | EP | the check itself fails → "The approval could not be checked; nothing was sent. Try again." |
| HR-GATE-DT-01 | DT | ON: allow low, reject (with / without risk), grant low / high never gated (userApproval stripped); OFF: allow high sent unchecked (stripped); ON → OFF → ON live |
| HR-GATE-EP-03 | EP | HIGH_RISK frozen, setting approvals.highRiskNeedsUser default on; gate tools exactly approval_answer, prompt_answer; argument userApproval |
| HR-BIND-DT-01 | DT | an approval cited for another request id / another session / the other tool's request → user-approval-other-request (message), nothing sent, still usable for its own request |
| HR-BIND-EP-02 | EP | useApproval gets {sessionId, requestId: approvalId} / {sessionId, requestId: promptId}; a give-back repeats ref and request |
| HR-BIND-ST-01 | ST | merged into the HR-GATE-ST-01 rows (named with both IDs): a settled card keeps its unused approval (once), still used after a restart; given back after a refusal → sent again, then used |
| HR-BRIDGE-EP-01 | EP | real bridge: both façade schemas expose optional userApproval {cardId, questionId}; a plugin's scoped client is gated (nothing reaches the link) and stripped when off |

Withdrawn with the permission card store (each drove `createAsks`, `ask_user({offer_id})`, handles, voiding,
reconciliation or escalation): ASK-UC-01…08, ASK-EP-01…07, ASK-BVA-01…03, ASK-DT-01…04, ASK-ST-01…03,
PLAT-UC-07, MULTI-ASK-EP/DT/ST/ROUTE, RFIX-F12-DT/ST, NODIRECT-EP-01…03, NODIRECT-DT-01, NODIRECT-LEGACY-*.

## History (before part 2)


Written from the requirements alone (R-FB-11, R-UI-12, R-CON-05, R-CON-06, R-CON-08; K3
`packages/core/contracts/ask-card.d.ts` and `ui.d.ts` `asks`; the user's decision Q3 = A; test design
PLAT-UC-07). The implementation (`packages/core/src/asks/`, and the browser half
`packages/fishball-ui/client.asks.js`, moved there from core by F-UI) was not
read. Every expected outcome below comes from those requirements.

Actors: S1, an agent session that calls `ask_agent` (the asker); Fishball's model (it may call
`ask_user`); core's link (`onPoll`, `callTool`); the user, who reads and answers cards on the Fishball
page (through `ui.asks` or the two Fetch routes).

## Use Cases

### ASK-UC-01: Fishball files an ask it cannot decide, and the user answers it (PLAT-UC-07)
- **Main**: S1's `ask` event is polled; Fishball's model calls `ask_user({offer_id})`; a card is
  filed with the ask's fields, state `open`, choices `allow` / `reject`; the user picks one, with an
  optional reason; core sends one `approval_answer` through the link; the card is `answered`.
- **A1**: Fishball decides itself (no `ask_user` call): no card, nothing in `list()`.
- **A2**: Fishball calls `ask_user` again for the same open ask: the same card, no duplicate.
- **E1**: nobody answers for 48 h (fake clock): the card stays open, nothing is sent.
- **E2**: the ask is settled or retired elsewhere after the card is filed: the card is `closed`; a
  late answer gets `expired` and sends nothing.
- **E3**: the ask is settled or retired before Fishball files it: `ask_user` answers `expired`, no card.
- **E4**: the link is down (or the connector refuses) when the user answers: the code comes back and
  the card stays open, so the user can answer again.
- **E5**: the user answers twice at once: one `approval_answer`, the second gets `already-settled`.

### ASK-UC-02: The Fishball page follows and answers the cards (routes)
- **Main**: the page opens `GET /api/fishball/asks/events` and gets a frame with the manager session id
  and the cards at once, then one frame per change; it posts `{approvalId, choice, text?}` to
  `POST /api/fishball/asks/answer` and gets `200 {ok:true}`.
- **E1**: a refused answer: `409 {ok:false, code}`; an unreadable body or invalid answer: `400`.
- **E2**: the routes are withdrawn: the open stream ends.

### ASK-UC-03: Cards survive a restart
- **Main**: the Fishball DSH stops and starts again; a new store over the same table lists the same
  cards with the same states; an open card can still be answered once, an answered one cannot.

### ASK-UC-04: The main DSH shows nothing (R-UI-12, Q-U2) — not in core's tests (see README.md)
- **Main**: no main-DSH package (dsh-connector, dsh-connector-ui, dsh-instance) loads the card's
  browser chunk or calls the card routes; the chunk is fishball-ui's own (`fishball-ui`, shipped in
  fishball-ui's `files`, F-UI); the routes are the only registrations the module makes.

### ASK-UC-07: Startup reconciliation deletes ended unfiled asks (Fishball's decision 2026-11-16)
- **Main**: at a start, `reconcile()` asks `approvals_list({sessionId})` once per session that has
  unfiled asks; an unfiled ask whose approvalId is not listed is deleted, a listed one is kept;
  `unknown-session` deletes every unfiled ask of that session; any other refusal or a rejected call
  keeps them all. Filed cards (open, answered, closed) are never touched, counted or listed for.
- **A1** two sessions: S1 ended, S2 live → S1's ask deleted, S2's kept.
- **E1** a deleted ask: `ask_user` → `expired` in the same process (a replay does not revive it),
  `unknown-offer` after another restart; no card, no `onChange`.
- **E2** no unfiled asks → `{deleted: 0, kept: 0}`, no call; no timer reconciles by itself.

## Derived cases (technique → rows)

| Id | Technique | Rows |
| --- | --- | --- |
| ASK-EP-01 | EP, `ask_user` arguments | 1 missing `offer_id` → `invalid-arguments`; 2 a number; 3 `null`; 4 an offer id never seen → `unknown-offer`; 5 the offer id of a `question` or `plan-review` event → `unknown-offer` (re-baselined by F-FIX: until the user's 2026-11-17 decision "Permission requests become cards", row 5 named a permission); 6 a seen ask → `{ok:true, card}` |
| ASK-EP-06 | EP, card-able offer types (F-FIX) | `permission` and `ask` → filed with K3's fields (question = prompt, choices exactly allow/reject, open); a permission with title `''` → `sessionTitle: null`; an unfiled permission → not listed |
| ASK-UC-08 | Use case, a permission card (F-FIX) | allow/reject × reason given or absent → one `approval_answer`, as for an ask, then answered; a settlement or retirement closes it (a late answer gets `expired`); ended before filing → `expired`; an `ask` still works beside it; system: a real DSH turn files it |
| ASK-ST-02 | State transitions + BVA on `offer.revision`, re-offer (F-FIX, corrected 2026-11-17) | Unfiled r1 → r2 (n+1) or r3 (n+2): replaced, not listed; the replaced id → `expired`; the new id files. Open (filed, unanswered) r1 → r2: replaced and unlisted until filed; r1 → `expired`; the answer commits r2's offerId. Same revision (a replay, open or unfiled) → nothing changes. Lower revision: r2 filed, then r1 → r2 stays filed and listed, r1 → `expired`; re-polling the page [r1, r2] → nothing changes; unfiled r3, then r2 → r3 stays the record (r2, never held, is refused). Answered → higher revision → unchanged, nothing sent. r1 → r2 → r3 → r1 and r2 → `expired`, only r3 files |
| ASK-ST-03 | State transitions, moves that act on one offer (F-FIX) | r1's answer is in flight when r2 replaces the record: the connector then answers r1 `expired` or `already-settled` → r2 stays open and unfiled and files; r1's answer succeeds → r2 is not marked answered. `ask_user(r1)` after r2 → `expired`, r2 not filed. A settlement by approvalId closes the filed r2 card or ends an unfiled r2; a retirement of r2's event closes it. Reconcile judges unfiled r1 ended, but r2 arrives during `approvals_list` → kept, r2 files; control without a re-offer → deleted |
| ASK-EP-07 | EP, card detail (F-FIX; the user, 2026-11-17: "Show arguments and reason") | argumentsStatus absent or `complete` → allow/reject; `truncated` or `unavailable` → reject only; no arguments → `arguments`/`argumentsStatus` null; allow on a truncated or unavailable card → `invalid-arguments`, nothing sent, reject still commits; a record stored by the pre-F-FIX module (git `c2995aa9`) lists with nulls after the upgrade and can be answered |
| ~~ASK-UI-01~~ (integration: fishball-ui's page) | EP, the drawn card (F-FIX; fishball-ui's real client.js and client.asks.js in the F-SETTINGS scripted page, render.mjs) | complete arguments → question, arguments and reason shown, Allow and Reject; truncated or unavailable → only Reject, plus a note that the arguments are incomplete; markup in the arguments or reason → shown verbatim as text, no element created; no arguments and no reason → question, Allow and Reject, no note |
| ASK-BVA-03 | BVA, the descriptor's reason (F-FIX) | `''`, `'   '`, `'\n\t'` → `reason: null`; `'x'` → `'x'` |
| ASK-EP-02 | EP, card fields | 1 every field from the event/descriptor; 2 empty title → `sessionTitle: null`; 3 descriptor choices non-empty → still exactly `allow`, `reject` |
| ASK-EP-03 | EP, invalid answers | 1 not an object (`null`); 2 a string; 3 `choice` missing; 4 `choice` not offered (`grant`); 5 wrong case (`Allow`); 6 `text` a number; 7 `text` `null` → each `invalid-arguments`, nothing sent, card open |
| ASK-EP-04 | EP, events that close a card | 1 settlement naming the card → closed; 2 settlement naming another ask → open; 3 retirement naming the ask's eventId → closed; 4 retirement naming the approvalId (not the eventId) → open |
| ASK-BVA-01 | BVA, reason text | absent, `''`, `'   '`, `'\n\t'` → the fixed line; `'x'`, `' x '`, `'\n\tx\n'` → `x` |
| ASK-BVA-02 | BVA, time | 48 h on a fake clock → open, nothing sent |
| ASK-DT-01 | Decision table, answer object | allow/reject × reason given/absent → decision, risk, reason |
| ASK-DT-02 | Decision table, connector answer | ok → answered; `already-settled` / `expired` → closed + that code; `disconnected`, `reason-required`, `arguments-incomplete` → open + that code; rejected call → `operation-failed`, open |
| ASK-DT-03 | Decision table, late answer / filing | answered card → `already-settled`; closed card → `expired`; unknown id → `expired`; `ask_user` on answered / closed / settled-unfiled / retired-unfiled → `expired` |
| ASK-ST-01 | State transitions | (none)→open by `ask_user`; open→open by `ask_user` again or a replay; open→answered; open→closed (settlement, retirement); open→open after a stays-open refusal, then →answered; answered→answered on a settlement or replay; closed→closed on a replay or settlement; first commit wins on two concurrent answers |
| ASK-EP-05 | EP, what reconcile reads | no asks → {0,0}, no call; only filed cards (session ended) → {0,0}, no call, cards unchanged; two unfiled asks of one session → one call |
| ASK-DT-04 | Decision table, reconcile | approvals_list answer (ok listed / ok not listed / ok empty / `unknown-session` / `not-managed` / `forbidden` / `disconnected` / `operation-failed` / rejected) × unfiled → deleted or kept; filed open/answered/closed × (not listed, `unknown-session`) → untouched, uncounted |
| ASK-UC-07 | Use case, reconcile | two sessions; replay after delete; another restart → unknown-offer; no onChange; same-process reconcile; no timer (48 h) |
| ASK-UC-05 | onChange | called with `list()` after filing, answering and closing; disposer stops it; a throwing listener affects no other |
| ASK-UC-06 | Link follow | `createAsks` follows `onPoll` once; `close()` disposes it; an ask polled after close is unknown |

Levels: integration (the module over a real dsh-storage-domain table and a fake link with K1 shapes)
and system (the `ask_user` tool registered in a real DSH tool runtime, called by a scripted model in a
real agent; the routes driven with real `Request` / `Response` objects).

## MULTI-1 (PLAN-MULTI §5, Q07; ask-card.d.ts `handle`/`source`/`voided`; ui.d.ts; SEAM_TARGETS `ask`)

Seam relayed 2026-11-18 (signatures only): `createAsks({targets: {callTool(source, name, args), live(source)}, table, logger})`
→ `{service, take(page, source), toolFor(source, modelName), reconcile(source), voidWhere(pred), close}`.
The F-ASKCARD rows above run with one target (`SOURCE.a`); every card oracle carries `handle` and
`source`, every answer goes by handle (`answer(approvalId)` and the `{approvalId}` route body are
withdrawn), and `ask_user` is the target's `mcp__<readable>__ask_user_<digest>`.

Re-baselined rows: ASK-UC-02 E1 (unknown handle → 404 `unknown-target`, a raw `{approvalId}` body → 400);
ASK-UC-06 main (the one-link subscription oracle is withdrawn; close() still stops the store);
ASK-EP-01 definition (tool) (namespaced name); ASK-DT-03 (unknown handles); ASK-EP-07 "stored before
F-FIX" is skipped (fresh install, no old-format reader: PLAN-MULTI §3.3, D09).

| Row | Technique | Oracle |
| --- | --- | --- |
| MULTI-ASK-EP-01 1 | EP (equal approvalId on A and B) | two cards, two handles = base64url tuple; `source` each its own |
| MULTI-ASK-EP-01 2 | EP (answer by A's handle) | one `approval_answer` on A only; B open, B's link untouched |
| MULTI-ASK-EP-01 3 | EP (filing tool) | B's ask_user cannot file A's offer (unknown-offer) |
| MULTI-ASK-EP-01 4 | EP (tool names) | each target's ask_user name is the frozen local-origin name; distinct |
| MULTI-ASK-DT-01 1–3 | DT (open/answered × removed/retired) | open → voided, answered stays; B unaffected; nothing sent |
| MULTI-ASK-ST-01 1 | ST (open → voided → answer → restart) | answer refused `expired`, nothing sent; still voided after restart |
| MULTI-ASK-ROUTE-01 | EP (route body handle) | B's handle → 200 on B only; unknown handle → 404 `unknown-target` |
| ASK-DT-03 unknown handle × 4 | EP (never seen / other target / other epoch / not a handle) | `unknown-target`, nothing sent |

Ambiguities: (1) a handle of an ask polled on a live target but never filed: `unknown-target` or K1
`expired` (both accepted); (2) `voidWhere(pred)`'s argument shape is not frozen (a source, or a card
carrying `source`, are both accepted).

## NO-DIRECT-TO-USER (the user, 2026-11-30; managed.mjs, notices.mjs)

A managed session's question or plan review never reaches the user from Fishball's side. Fishball asks the
user itself with its own `ask_user` card and answers with `question_answer`; the session's own card stays
the user's direct way. The phase-2 MANAGED-* rows (2026-11-28: managed rows in the pile, `handedToUser`,
turn-end `toUser`, collected row answers, plan-review answers) are withdrawn.

| Id | Technique | Rows |
| --- | --- | --- |
| NODIRECT-EP-01 | EP, offer type | a polled `question` / `plan-review` → no card, no onChange, no tool call; `ask_user({offer_id})` → `unknown-offer` (also after a restart); beside a permission only the permission files |
| NODIRECT-DT-01 | Decision table, turn end | question / plan review × flag true / absent → nothing sent (also after `retryHandoffs`); one turn end over question, plan review, permission true / false / absent → one `approval_answer` escalate for the opted-in permission; a disconnected escalation is retried, never a question |
| NODIRECT-EP-02 | EP, answer shapes | `{answers}`, `{approve}`, `{approve:false, feedback}`, `{feedback}` on a permission card → service `invalid-arguments` / route 400, nothing sent; route `{choice}` beside those fields → only the choice is the answer |
| NODIRECT-EP-03 | EP, createAsks() surface | no `handedToUser`; `answered` with question_answer args changes nothing; with approval_answer args still ends an unfiled permission |
| NODIRECT-LEGACY-EP-01 | EP, a stored record with `kind` | managed-question / plan-review × filed / unfiled → the table opens, not listed, `{choice}` → `unknown-target`, `{answers}` → `invalid-arguments`, `ask_user` → `unknown-offer`, nothing sent; beside a permission card the card still lists and answers; a turn end and `retryHandoffs` never hand it off |
| NODIRECT-LEGACY-DT-01 | Decision table, reconcile | legacy records only (this epoch / several epochs) → deleted, nothing sent; beside an ended unfiled permission and a card → the only call is `approvals_list` for the permission's session; legacy and ended deleted; the card stays |
| NODIRECT-LEGACY-ST-01 | State transitions | stored → opened (unlisted) → reconciled (deleted) → restarted (still gone, `unknown-target`), nothing ever sent |
| NOTICE-EP-01 / -DT-01 / -DT-02 (re-baselined) | EP, DT | a polled managed question / plan review (every title partition) → no notice; the target-row destination is shown with a permission; a turn end over managed offers → no notice, no row, no question_answer; beside an opted-in permission → one notice, the permission's |

## R3 slimming (phase 2, 2026-12-05)

- NOTICE-EP-01 (header title) is BVA-01's 1-question row and NOTICE-EP-02 (question text title) DT-01's
  standalone row; both rows carry the two IDs.
- NOTICE-ST-02's two rows are one sequence: partial withdrawal → nothing; a later card → its single title;
  withdrawing that card and the first card's last question → nothing more.
- The notices settle on loop turns plus a 30 ms spell instead of 300 ms: the notices have no timer of their
  own (one dispatch per feed change).

## Question card context, detail and images (C1 / C3, 2026-12-10)

Fishball's `ask_user` takes an optional card-level `context` (Markdown, ≤ 4000 characters), a per-question
`detail` (Markdown, ≤ 2000) and `images: [{path, caption?}]` (≤ 6 absolute paths to PNG / JPEG / GIF / WebP
files by magic bytes, ≤ 10 MB each), placed in context as `![…](image:n)`. Core keeps copies; the owner-only
GET /api/fishball/asks/image?card&n serves them until the card settles, when they are deleted. Rows:
[content.mjs](<content.mjs>), image fixtures [images.mjs](<images.mjs>).

| Id | Technique | Rows |
| --- | --- | --- |
| CARD-EP-01 | EP | QUESTION_CARD.limits; QUESTION_PARAMETERS has optional context / images / detail, top level closed |
| CARD-EP-02 | EP | context and detail kept verbatim; absent when not given (images too) |
| CARD-BVA-01 | BVA | context 1 / 4000 (also CJK) / 4001; detail 2000 (also CJK) / 2001 on questions[1] → filed whole or "<path>: at most N characters" |
| CARD-EP-03 | EP | context / detail as number, object, array, boolean → "<path>: must be a string when given" |
| CARD-EP-04 | EP | PNG, GIF, JPEG SOF0 / SOF2, WebP VP8 / VP8L / VP8X → listed {url, width, height}, served bytes, type, nosniff, private; type by magic bytes, not extension; order, captions, page-relative encoded url; unreferenced images |
| CARD-EP-05 | EP | images[1] relative, text, BMP, empty, missing, directory, bare string, null, no path, numeric path, numeric caption; images not an array → refusal naming the path, nothing filed, no copy left |
| CARD-BVA-02 / -03 | BVA | 6 / 7 images; 10 MB / 10 MB + 1 byte |
| CARD-BVA-04 | BVA | image:2 of 2 filed; image:3 of 2, image:1 of 0, image:7 of 6 → "context: image:n has no images[n-1]" |
| CARD-DT-01 | DT | four problems in one call → all listed |
| CARD-DT-02 | DT | route options like events; unknown card, n 0 / 3 of 2 / 7 / abc / -1 / 1.5 / missing, card missing, a card without images, a missing copy → 404 |
| CARD-ST-01 | ST | original overwritten / deleted after filing → the filed bytes still served |
| CARD-ST-02 | ST | withdraw one of two → served; withdraw the rest → 404, copies deleted |
| CARD-ST-03 | ST | answered in two sends, not yet delivered → served; delivered → 404, copies deleted; one send likewise |
| CARD-ST-04 | ST | two cards: settling one deletes only its copies |
| CARD-ST-05 | ST | restart keeps context, detail, images and serving |
| CARD-EP-06 | EP | questionSchema.parse: a stored record with and without context / detail / images |
| CARD-PROMPT-EP-01 | EP | PERSONA_ROLE names context, detail, image:; no "file each as a one-line card row"; the tool description names them |

## Answers after the native-composer change (the owner, 2026-12-11, R7)

Approach D's composer parsing is removed. The browser deck captures a send from DSH's own composer while a card is
expanded and POSTs it at once through `/api/fishball/asks/answer` (one card, one question per send); core steers ONE
reply message (the readable summary line(s), a blank line, `Fishball question card answer: ` + JSON
`{cards: [{cardId, answers}]}`) and settles the cards when DSH admits it. An owner chat message — with
`[ask:<cardId>/<questionId>]` header lines or without — answers nothing. A projected card whose provider REFUSES the
answer at admission (onAnswer throws an error carrying a string `reason`) gets its answers back as `returnedAnswers`
(`{id, selected, custom?, returnedAt, reason?}`), the reply leaves its outbox (never retried) and the other cards of
the reply still settle; a provider that is gone keeps the admitted reply in its outbox. ask_user's description and the
persona name no `[ask:` / `[/ask]` / `[skip]`; the description names the envelope, one question per send, others
possibly still pending, an empty selection without text = skipped, and that a message without the envelope answers
nothing. Rows: [composer.mjs](<composer.mjs>) (the store with a stand-in manager whose watchers hear admitted
user/message events — the owner's own messages and core's steered reply with its source and content — the real waiting
rows as the projected source); through the real manager: [../manager/question-composer.mjs](<../manager/question-composer.mjs>).

### CARD-COMPOSER-UC-01: answers arrive only through the answer route
- **Main**: the deck POSTs one question's answer; the admitted reply settles it (an own card's question, or a projected
  card through its provider's onAnswer); the card's other questions stay pending.
- **A1**: an owner message with approach D's block (closed, open header, `[skip]`, the approve label, split text blocks),
  from the owner, a non-owner or in another session, settles nothing; so does any ordinary message.
- **E1**: the provider refuses → the answer is given back with its reason (a non-blank string only), not retried on a
  restart or when the provider registers again; a later route answer settles it.
- **E2**: the provider is gone at admission → nothing given back, no onAnswer; the reply stays in the outbox.

| Id | Technique | Expected outcome |
|---|---|---|
| CARD-COMPOSER-DT-01 ×24 | DT | 8 approach D block forms × 3 sources (owner in the manager session, non-owner, owner in another session) → nothing settles: own, approve and projected questions pending, no onAnswer, nothing given back, no approval; an earlier route skip stands |
| CARD-COMPOSER-DT-05 ×11 | EP | ordinary owner messages (plain, lines, a label, labels, the approve label, the old `[skip]`, the old `[/ask]` then text, text and image, blank, image only, no content) → nothing settles |
| CARD-COMPOSER-EP-04 ×4 | EP | a projected card (requiresAnswer, source) answered through the route: label / labels / labels and custom / custom → onAnswer only after admission, with that shape; the card leaves |
| CARD-COMPOSER-ST-01 | ST | a 3-question card: [ask:] block (nothing) → route answers one (two pending) → [ask:] block (nothing) → route skip → route answer → settled; report answered / skipped |
| CARD-COMPOSER-ST-02 | ST | an approve question: an [ask:] block approves nothing; the route's approving label does, once |
| CARD-REFUSED-EP-01 ×6 | EP/BVA | onAnswer throws with a reason / none / empty / blank / a non-string → given back with the reason only when a non-blank string; custom text given back as sent |
| CARD-REFUSED-ST-01 | ST | refused → restart and re-registration replay nothing, the reason survives → a route answer the provider takes settles → no stale reason |
| CARD-REFUSED-DT-02 ×3 | DT | one reply: a projected card (refuses / gone / takes) then an own card → the own card settles; the projected card is given back / kept / settled |
| CARD-REFUSED-DT-03 | DT | one reply over two projected cards, one refused → the other settles |
| CARD-REFUSED-DT-04 | DT | after review (R7.6): the provider takes the answer, then the store's table write fails → not turned into a give-back: no returnedAnswers on the card (a part-way refusal inside one card cannot be built: a projected card carries one question) |
| CARD-REFUSED-ST-02 | ST | provider gone at admission → no onAnswer, nothing given back, also after it registers again and after a restart |
| CARD-COMPOSER-EP-05 | EP | QUESTION_CARD.description: no `[ask:` / `[/ask]` / `[skip]`; the envelope, user messages, one question per send, others pending, empty = skipped, no envelope → nothing |
| CARD-COMPOSER-EP-06 | EP | PERSONA_ROLE names no `[ask:` / `[/ask]` / `[skip]` |
| CARD-COMPOSER-SYS-DT-01 ×8 | DT | through the real manager: owner / non-owner × closed block / open header / `[skip]` block / plain → the card stays listed |

Retired with approach D: CARD-COMPOSER-EP-01…03, -BVA-01…06, -DT-02…04, -ST-03, -CONTRACT-01 (the block parser and
its section rules; composer-answer.js is deleted).

## CORE-1…5: the composer's images and files ride with a card answer (the owner's send-back, 2026-12-11)

The deck posts `{cards: [one answer], attachments: [SubmitAttachment parts]}` when DSH's composer held attachments.
Core checks the parts' shapes (CORE-1), admits them with DSH's own services for the manager's agent (CORE-2), steers ONE
message `[text block as before, …admitted blocks]` (CORE-3), keeps the blocks with the queued reply for recovery and the
projected cards' admission check (CORE-4), and accepts only an exact repeat of a queued send (CORE-5). Rows in
[attachments.mjs](<attachments.mjs>).

| Id | Technique | Rows |
| --- | --- | --- |
| ATTACH-SHAPE-EP-01 ×26 | EP/BVA | attachmentPartsOf: undefined → [], [], one image, a named image, a file, image/file/image → the parts; null, an object, a string, a number, true, [null], ['x'], [{}], a text part, an unknown type, an image without data / mediaType, numeric data / mediaType / name, an image with an extra field, a file without / with a numeric receiptId, a file with an extra field, good parts plus one bad → undefined |
| ATTACH-ROUTE-DT-01 ×26 | DT | the route passes {cards, attachments} (one / three / []) as service.answer(cards, parts); each malformed value of SHAPE-EP-01 through the real cards → 400 invalid-arguments, admitAttachments never called, nothing steered or claimed; the service's invalid-arguments / images-unsupported / already-settled → 400 / 409 / 409 |
| ATTACH-ROUTE-ST-01 | ST | the real route: malformed → 400; admission refusals → 409 / 400, nothing steered; then accepted → one message ending with the image's block |
| ATTACH-ADMIT-BVA-01 | BVA | no parts → {ok: true, content: []}, no service called (none present, no image input) |
| ATTACH-ADMIT-DT-01 ×11 | DT | inline image / file / a receipt resolving to an image × image input on/off; unknown receipt → invalid-arguments; images off with an image → images-unsupported (admitPromptContent never called); AttachmentError → invalid-arguments; no store / no upload service → operation-failed; receipts resolved for the given agent, in order |
| ATTACH-ADMIT-EP-01 | EP | png, file, image receipt, named jpeg → the blocks in that order |
| ATTACH-MSG-EP-01 | EP | an own card answered with [png, file] → admitAttachments(the manager agent, the parts) once; content = [the text block a send without attachments writes, block, block] |
| ATTACH-MSG-BVA-01 ×2 | BVA | attachments absent / [] → content is exactly one text block |
| ATTACH-CARDS-DT-01 ×3 | DT | admitAttachments refuses invalid-arguments / images-unsupported / operation-failed → that refusal, nothing steered, the question pending, a later send without attachments accepted |
| ATTACH-CARDS-DT-02 | DT | no admitAttachments option: a send with attachments → operation-failed, nothing claimed; without attachments as before |
| ATTACH-REPEAT-ST-01 | ST | queued send with [png, file] → exact repeat ok, nothing new; [png] only / reordered / without → already-settled, nothing sent |
| ATTACH-CHECK-DT-01 ×5 | DT | a projected card's reply admitted with identical content → accepted; blocks dropped / reordered / an attachmentId changed / an extra block → no onAnswer, given back (pending again, the answer in returnedAnswers) |
| ATTACH-RECOVER-ST-01 | ST | queued → restart → a re-steered reply has the identical content; the original admitted → the same outcome as without attachments |
