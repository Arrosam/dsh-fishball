# fishball-ui's tests

fishball-ui's own tests ([docs/testing/README.md](<../../../../docs/testing/README.md>)). fishball-ui is a
separate package nested in fishball-core's folder (`packages/core/ui`, its own manifest) and shipped
inside fishball-core's tarball, which excludes `ui/tests/`. Its tests and fishball-core's never run
each other: these reach only fishball-ui's own files and `fishball-test-helpers/*` (its manifest declares
no dependency, so the seam's values are copied in [support/seam.mjs](<support/seam.mjs>)). Nothing of
core runs: what core would serve (page-stream frames, routes, its settings namespace) is scripted.
Shared page and browser support for several areas is in [support/](<support/>).

```bash
node scripts/test.mjs fishball-ui                  # all entry files
node scripts/test.mjs fishball-ui --list           # the entry files, nothing run
node scripts/test.mjs fishball-ui --file=pairing   # one entry file
node scripts/test.mjs fishball-ui --against=<ref> -- --test-name-pattern=<ID>
```

## Areas

Counts are the cases each entry registers. Browser rows skip where no Chromium exists.

| entry | area README | what it covers | case-id prefixes | cases |
|---|---|---|---|---|
| `approval-card.test.mjs` | — | approval cards (the owner's report, 2026-12-11; P2/P3): the not-approving line [data-fishball-deck-not-approving] (DT of the field text: blank / a label / free text; EP of card kinds; ST across typing, picks, DSH composer edits and switches, en/zh); confirming on the card never sends or locks DSH's composer (phase plain, no submit, the block written, editable) and DSH's send marks it sent — question, approval and review cards × Enter / arrow; an attachment; an empty answer and an unrelated message; a confirmed answer re-edited in DSH's composer (live deck page; shared steps in [support/deck-steps.mjs](<support/deck-steps.mjs>)) | DECK-APPROVE-*, DECK-NOSEND-* | 29 |
| `acceptance-task-review-waiting.test.mjs` | — | a Task Board review (a projected card of source `fishball-taskboard:review`) is a Review card of the question deck beside the questions, answered like a question card, none in another conversation, withdrawn by a frame (live deck page) | TBPICK-PANEL-ST | 1 |
| `brand.test.mjs` | [brand/](<brand/README.md>) | the sidebar brand row: mark, wordmark, states, the manager-session button, accessible names, slot faults, the reply avatar | BRAND-*, LOGO-FIX, AVATAR-* | 103 |
| `connections.test.mjs` | [connections/](<connections/README.md>) | the page's one live connection, whatever readers are mounted; demultiplexing, health, Reconnect | CONN-* | 31 |
| `contrast.test.mjs` | [contrast/](<contrast/README.md>) | WCAG contrast of the question deck's composer-copy placeholder (en/zh) and the closed pile's count, light and dark, on the live deck page; DSH tokens only (deck elements and the sidebar target list); the default-placeholder control | DECK-CONTRAST-*, UIFF-TOKENS-EP-01, UIFF-ORACLE-CTRL-01 | 14 |
| `host-binding.test.mjs` | [host/](<host/binding-cases.mjs>): the Node row binds through `FISHBALL_HOST`'s apiVersion | HOST-BIND-* | 2 |
| `model-dialog.test.mjs` | [model-dialog/](<model-dialog/README.md>) | absence of the legacy picker, the sidebar DSH targets and their actions, no target permission card (R5), running sessions | MODEL-REMOVED-*, TGT-VIEW/SB/DOCK/ASK-*, SES-VIEW/SB-* | 210 |
| `package.test.mjs` | [package/](<package/README.md>) | manifests and shipped specifiers, the part loader, fishball-page's navigation, the narrow bar and sheet; fishball-page hides connector event batches and the pending-requests reminder from the chat (R4, hidden-input-cases.mjs) | UI-*, EFIX3-UI-GUARD-01, FRAME-READY, UIPF-NAV-*, MULTI-NAV/BAR/SHEET/DRAWER-*, R3B-07, NARROW-*, LOGO-FIX, SHOT-TARGET-URL-*, HIDE-* | 98 |
| `page.test.mjs` | [page/](<page/README.md>) | fishball-page's LITE guards in a real browser: shortcut remapping, launchers kept out of reach, the return to the manager | LITE-*, B3-* | 36 |
| `pairing.test.mjs` | [pairing/](<pairing/README.md>) | the pure pairing view model; the Node row registers no pairing route | PAIR-* | 68 |
| `pile-fit.test.mjs` | — | the closed pile line fits its dock (the owner's bug, 2026-12-11: a long front title pushed it past the composer's right edge), on the live deck page ([support/deck-live.mjs](<support/deck-live.mjs>)) with the column narrowed in place: R1 never wider than the dock (column widths × title shapes EP), R2 the label and the peek truncate on one line with an ellipsis inside the banner, the peek first (DT per width band, BVA ±2px at the label's edge), R3 the tag, dot, tick and chevron keep their size, R4 the wide look and the dock's width formula unchanged (BVA around its max-width) | PILE-FIT-* | 36 |
| `question-deck.test.mjs` | — | the question deck (owner-approved design v9, 2026-12-10; approach D, the owner 2026-12-11), black-box in a live Chromium page ([support/deck-live.mjs](<support/deck-live.mjs>): fishball-ui's real entry and asks chunks, DSH's page styles, the `conversation.input.dock` seat with `renderSlot` and the session input face — a scripted `{draft, draftRev, phase}` with `useInput` / `inputActions.captureInsertion/insertText` recorded — and a stand-in of DSH's composer, a DOM-keeping test React [support/deck-react.mjs](<support/deck-react.mjs>)); fixtures, words and the block oracle `blockOf` in [support/deck-cards.mjs](<support/deck-cards.mjs>). R1 registration (dock entry only, child list slot, nothing in `conversation.composer`, the window drawn by the dock, the pile line hidden while open); manager only (frame × session DT, card partitions); entries, titles, askedAt order, kinds DT (own / review source / other projected × approve); the closed pile (count BVA 0/1/99/100, open by click en/zh, arrival dot, conversation switch, ✓ k, sent not counted); the window (n / N, ‹ ›, arrivals behind, front content order, open across a reload; layout: descriptions at the card bottom EP incl. a review card, long cards, fit −1/0/+1 BVA; exits play once: answer, Skip, ‹ ›, a DSH send, the last answer's close); geometry, the window height (measured from the dock seat) and the hit area; R2 the card as answer editor (Enter / Shift+Enter / IME isComposing and keyCode 229 / blank BVA, the arrow 'Confirm this answer' en/zh, drafts, storage faults, never a Send answered button or a POST); R6 pick warning ST (single and multi: typed BVA, same option twice, re-target, typing, ‹ ›, back tab, adoption); R3 the composer block (answer-rule DT, option-label DT, formatting EP, every change writes with the span contract, the user's text kept, arrival order, no write while sending); R4 adoption (edited answer, [skip], hand-added and deleted sections); R5 send detection with the 500ms settle window (accepted, cleared 150ms after plain = sent, all sent closes, refused, refused then cleared by hand at 900ms, own text only); R7 answered state and closing BVA; R10 the last card's exit plays to its end inside the still-mounted, still-open window (single / two cards × answer / skip; sent cards leave without an exit animation); stale locks; returned answers; R9 a host without the input face; R11 the composer link only in the manager's dock on a live frame (another session, before the first frame after a reload, stale); R12 guarded writes (the rendered draftRev, DT of \r / a header further down, BVA of a chip's offset against the old block); R13 a double close closes once; images; R8 review cards en/zh, stale and withdrawn; A "one card, one answer" (the owner, 2026-12-11): the expanded card = the open window's front — DT of window state × front × answers → the draft (the front's header last, no [/ask]; closed: no header of an unanswered question), EP of text typed after the header in DSH's composer (free, label, labels, a review's option, two lines) and its send, ST of open / close / switch (‹ ›, a back tab) / close with typed text, a reload keeping the expanded card (fishball-asks:order; first / middle / last / closed), a sent header with nothing under it marks nothing sent, a contributed row in front gets no header ; B the answered card (the owner, 2026-12-11): no fling or stamp (B1), a green border flash then the switch's own drop (B2: the answer recorded at once, the drop after MOTION.flash.ms, the same copies as ‹ ›), one rotation when confirm / Skip / ‹ › / a tab comes during the flash (B3), Skip drops at once (B4), the last card drops with nothing surfacing and the window closes after (B5), reduced motion rotates at once (B6), one shared flash class with a colour per use ; E the footer status follows the block (the owner's F1): the line → the status DT en/zh (blank: none, no ok mark; text, confirmed or not; [skip]), and ST confirm → edit on the card / pick / edit in DSH's composer (also while behind), skip ↔ text, a reload after an edit — the status, one owner in fishball-asks:answers / drafts, the sent draft carrying the latest ; D a given-back answer's reason shown as given (review / question / none, per question) and a question's maxLength (BVA N-1 / N / N+1, astral, trimmed × Enter / arrow; the zh line follows the text; no maxLength unbounded) ; a long answer (short / long with spaces / 600 unbroken CJK × en/zh) keeps the answer block, options, composer copy card and footer status inside the front card (DECK-LAYOUT-EP-03) | DECK-*, DECK-EXPAND-*, DECK-FLASH-*, DECK-STATUS-*, DECK-REFUSED-*, DECK-LONG-* | 243 |
| `recommended.test.mjs` | [recommended/](<recommended/README.md>) | the Fishball Recommended tab: data, the `plugins.tab` seam, Install, presence | TC-20…34, RV-01…10 | 65 |
| `step-review-waiting-row.test.mjs` | — | a procedure step review card in front: tag Review, the Task review chip, the task title on its tab, "复核第 n/N 阶段：<step>" in its question, the 批准 option (Chinese only, item C) (live deck page) | TBPS-R-11 | 1 |
| `stream.test.mjs` | [stream/](<stream/README.md>) | stream health of the asks views (the open deck locks and shows the notice; Reconnect; the stream held while the pile or the window is mounted); the ask time in the UI language | HEALTH-*, TIME-DT-01 | 13 |

[guards/](<guards/README.md>) has no entry file: its old rows observe fishball-core's guard report with
fishball-ui present, so they are integration rows.

## Regression rows

The contrast fixes (UI-FIX-F, RESHOOT fix 1) predate fishball-ui's move under `packages/core/ui`
(117cb2a2), so `--against` cannot reach them; the base-commit measurement is in
[contrast/](<contrast/README.md>).

The pile-fit rows are new with their fix, so `--against` cannot run them on the base commit either: on
921f1131c's chunks 26 of the 36 fail (every R1/R2/R3 row with a long title or a column below 300px: the pile
is as wide as its unwrapped text); the R4 rows and the short title at 320px and wider pass.

## Not here

Rows that need fishball-core (or fishball-taskboard) beside fishball-ui are listed in each area README
and run in the integration packages: [`integration-page-stream`](<../../../integration-page-stream/>),
[`integration-release`](<../../../integration-release/>) and
[`integration-amenities`](<../../../integration-amenities/README.md>). What the old `test/` tree covered
is in [docs/testing/inventory/fishball-ui.md](<../../../../docs/testing/inventory/fishball-ui.md>).
