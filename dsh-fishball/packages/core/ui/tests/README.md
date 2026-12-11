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
| `approval-card.test.mjs` | — | approval cards (the owner's report, 2026-12-11; P2 kept by the native composer requirements R5): the not-approving line [data-fishball-deck-not-approving] follows DSH's composer draft (DT of the draft: blank / a label / free text; EP of card kinds; ST across DSH edits, option clicks with the pick tooltip and switches by back tabs, en/zh); an approval card answered from DSH's composer (approving label / other label / free text × Enter / send button → one POST, DSH's handler never runs, submit() never called, DSH's composer editable) (live deck page; shared steps in [support/deck-steps.mjs](<support/deck-steps.mjs>)) | DECK-APPROVE-* | 22 |
| `acceptance-task-review-waiting.test.mjs` | — | a Task Board review (a projected card of source `fishball-taskboard:review`) is a Review card of the question deck beside the questions, with its option, no Skip and no answer field, none in another conversation, withdrawn by a frame (live deck page) | TBPICK-PANEL-ST | 1 |
| `brand.test.mjs` | [brand/](<brand/README.md>) | the sidebar brand row: mark, wordmark, states, the manager-session button, accessible names, slot faults, the reply avatar | BRAND-*, LOGO-FIX, AVATAR-* | 103 |
| `connections.test.mjs` | [connections/](<connections/README.md>) | the page's one live connection, whatever readers are mounted; demultiplexing, health, Reconnect | CONN-* | 31 |
| `contrast.test.mjs` | [contrast/](<contrast/README.md>) | WCAG contrast of the question deck's closed pile count, light and dark, on the live deck page; DSH tokens only (the front card's options, the pile count, the sidebar target list) | DECK-CONTRAST-DT-02, UIFF-TOKENS-EP-01 | 8 |
| `deck-attachments.test.mjs` | — | UI-5 (the owner's send-back, 2026-12-11): images and files from DSH's composer ride with a card answer, on the live deck page (the harness's stand-in of DSH's conversation service: serializeDraftAttachments / releaseDraftAttachment, and inputActions.removeAttachment, recorded): DT of text × attachments (one image; image, file, image; a file) × Enter / the send button → one POST {cards, attachments: [the parts in order]}, then setDraft('') and removeAttachment + releaseDraftAttachment for every sent id; text only → no attachments field; blank text with attachments swallowed (BVA); no card expanded → DSH's own (EP); ST: refusals (409 images-unsupported, 400 invalid-arguments, no answer) remove nothing and a resend sends the same body; serialization rejects → nothing posted, card/draft/attachments stay; an attachment added while the post is held stays; a draft edited meanwhile is not cleared but the sent attachments leave | DECK-ATTACH-* | 18 |
| `deck-window.test.mjs` | — | the open window after the owner's send-back (2026-12-11), on the live deck page (the column and LITE's frame inside DSH's app root `#root`): UI-1 no backdrop wall (the sheet filled with var(--dsw-alias-bg-base), no box-shadow, no top edge line; light/dark × wide/narrow); UI-2 no pager and no collapse button (no hooks, no buttons, no "n / N" in the head; en/zh × 1/3 cards; the sent note in the head); UI-3 click-outside collapse: DT of click targets (front tab / question / scroll area, an option, Skip, a back body, DSH's editor / menu / send button / card padding, a floating layer portaled to body → stays open; the head's title, the empty sheet, the page sidebar, a page header action, the sidebar stopping propagation, the transcript above the capped window → closes), a back tab selects, the image viewer (click / Escape) closes only itself; ST: the opening click, closed → reopen, press without release, no Escape / no timer | DECK-BACKDROP-EP-01, DECK-HEAD-*, DECK-OUTSIDE-* | 32 |
| `host-binding.test.mjs` | [host/](<host/binding-cases.mjs>): the Node row binds through `FISHBALL_HOST`'s apiVersion | HOST-BIND-* | 2 |
| `model-dialog.test.mjs` | [model-dialog/](<model-dialog/README.md>) | absence of the legacy picker, the sidebar DSH targets and their actions, no target permission card (R5), running sessions | MODEL-REMOVED-*, TGT-VIEW/SB/DOCK/ASK-*, SES-VIEW/SB-* | 210 |
| `package.test.mjs` | [package/](<package/README.md>) | manifests and shipped specifiers, the part loader, fishball-page's navigation, the narrow bar and sheet; fishball-page hides connector event batches and the pending-requests reminder from the chat (R4, hidden-input-cases.mjs) | UI-*, EFIX3-UI-GUARD-01, FRAME-READY, UIPF-NAV-*, MULTI-NAV/BAR/SHEET/DRAWER-*, R3B-07, NARROW-*, LOGO-FIX, SHOT-TARGET-URL-*, HIDE-* | 98 |
| `page.test.mjs` | [page/](<page/README.md>) | fishball-page's LITE guards in a real browser: shortcut remapping, launchers kept out of reach, the return to the manager | LITE-*, B3-* | 36 |
| `pairing.test.mjs` | [pairing/](<pairing/README.md>) | the pure pairing view model; the Node row registers no pairing route | PAIR-* | 68 |
| `pile-fit.test.mjs` | — | the closed pile line fits its dock (the owner's bug, 2026-12-11: a long front title pushed it past the composer's right edge), on the live deck page ([support/deck-live.mjs](<support/deck-live.mjs>)) with the column narrowed in place: R1 never wider than the dock (column widths × title shapes EP), R2 the label and the peek truncate on one line with an ellipsis inside the banner, the peek first (DT per width band, BVA ±2px at the label's edge), R3 the tag, dot and chevron keep their size (no answered tick since the native composer requirements, 2026-12-11), R4 the wide look and the dock's width formula unchanged (BVA around its max-width) | PILE-FIT-* | 36 |
| `question-deck.test.mjs` | — | the question deck (owner-approved design v9, 2026-12-10; the owner's native composer requirements R1–R6, 2026-12-11), black-box in a live Chromium page ([support/deck-live.mjs](<support/deck-live.mjs>): fishball-ui's real entry and asks chunks, DSH's page styles, the `conversation.input.dock` seat with `renderSlot` and the session input face — a scripted `{draft, draftRev, phase, occurrences, attachmentIds, queue}` with `useInput` / `inputActions.setDraft` recorded — and a stand-in of DSH's composer card: `[data-composer-card]` with the `[data-composer-input]` editor, the command-menu button and the `aria-busy` send button, DSH's own handlers recorded; a second conversation's composer on request; a DOM-keeping test React [support/deck-react.mjs](<support/deck-react.mjs>)); fixtures, words and the route body `answerBody` in [support/deck-cards.mjs](<support/deck-cards.mjs>). Registration and manager only; entries, titles, kinds; the closed pile (count BVA, open en/zh, arrival dot, switch, no ✓ n); the window, layout, exits once, the last card's drop, geometry, height, hit area; R1 no field on any card kind (en/zh), DSH's composer never disabled; R2 the send gestures DT (Enter, Ctrl/Cmd, Shift, Alt, AltGraph, Ctrl+Cmd, Shift+Ctrl/Cmd, isComposing, 229, data-composer-composing, the candidate menu with / without a highlighted row, the + launcher, held Enter; trusted rows), the compositionend window BVA (0 / 5 / 40 ms), phases DT, a locked editor and a disabled send button, the send button DT (draft × attachments), the interception's conditions DT (closed, a contributed row, another session, stale / closed stream, another conversation's composer), accepted (a slash line is the answer; setDraft(''); the card leaves; the sent note), the optimistic leave and refusals EP (the card back with the refusal, an unknown code shown as-is en/zh, re-worded on a language switch, over an older reason), in flight, blank BVA, maxLength 500 BVA (astral, padded, zh review), the draft → wire DT, one card one question; R3 no answered marks; R4 checked from the draft DT, writes at once (single / multi toggles), picks ignored outside plain / claimed (phase DT), option and Skip keep the focus in DSH's editor, the pick tooltip ST (en/zh, moved, gone → shown again, equal fades, a click during the fade-out); R5 refusal reasons, reviews (复核 / 任务复核, 接受, send-back text); R6 the green flash with the slide at once, Skip without a flash, reduced motion; staleness, storage faults, no input face; images. The owner's send-back (2026-12-11): the pager and ⌄ are gone, so switching is a back tab's click and closing a click outside (support/deck-steps.mjs clickBackTab / stepNext / switchTo / closeDeck; DECK-WIN-ST-01, DECK-HIT-EP-02 now: an empty point beside a back tab closes and selects nothing; DECK-CLOSE-ST-01 two outside clicks); UI-4 the 720px height cap (DECK-HEIGHT-BVA-03 measured 719 / 720 / 721 / 2400 → 719 / 720 / 720 / 720, -BVA-04 a tall column on open, -ST-07 a long card scrolls in the capped window); UI-6 an option click moves the focus into DSH's editor, the caret at the end (DECK-FOCUS-DT-02: single / multi × written / tooltip only × locked / ignored phase / Skip; DECK-FOCUS-ST-02 option → Enter answers) | DECK-* | 262 |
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
