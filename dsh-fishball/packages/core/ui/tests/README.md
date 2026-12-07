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
| `brand.test.mjs` | [brand/](<brand/README.md>) | the sidebar brand row: mark, wordmark, states, the manager-session button, accessible names, slot faults, the reply avatar | BRAND-*, LOGO-FIX, AVATAR-* | 103 |
| `connections.test.mjs` | [connections/](<connections/README.md>) | the page's one live connection, whatever readers are mounted; demultiplexing, health, Reconnect | CONN-* | 31 |
| `contrast.test.mjs` | [contrast/](<contrast/README.md>) | WCAG contrast of the ask card's reason placeholder and open badge, light and dark; DSH tokens only | UIFF-*, RESHOOT-ASKBADGE-* | 25 |
| `host-binding.test.mjs` | [host/](<host/binding-cases.mjs>): the Node row binds through `FISHBALL_HOST`'s apiVersion | HOST-BIND-* | 2 |
| `host-parity.test.mjs` | [host/](<host/browser-constants.mjs>): constants restated by fishball-page's and fishball-ui's browser files equal their owners' exports | HOST-PARITY-* | 6 |
| `model-dialog.test.mjs` | [model-dialog/](<model-dialog/README.md>) | absence of the legacy picker, the sidebar DSH targets and their actions, no target permission card (R5), running sessions | MODEL-REMOVED-*, TGT-VIEW/SB/DOCK/ASK-*, SES-VIEW/SB-* | 210 |
| `package.test.mjs` | [package/](<package/README.md>) | manifests and shipped specifiers, the part loader, fishball-page's navigation, the narrow bar and sheet; fishball-page hides connector event batches and the pending-requests reminder from the chat (R4, hidden-input-cases.mjs) | UI-*, EFIX3-UI-GUARD-01, FRAME-READY, UIPF-NAV-*, MULTI-NAV/BAR/SHEET/DRAWER-*, R3B-07, NARROW-*, LOGO-FIX, SHOT-TARGET-URL-*, HIDE-* | 98 |
| `question-cards.test.mjs` | — | manager-only question cards and the Waiting for you pile: one-line rows, collapse/expand, the folding pile and its arrival mark, one-step Skip, withdrawn rows, settling, and free-text and single/multiple-choice answers; batched answers (a multi-question card's rows mark, focus moves to the next unmarked question, the last mark or the bottom "Send answered questions" sends one POST per card; marks in sessionStorage; stale and refused sends); after an accepted send the sent rows stay answered and locked until the next frame; a stale label drops its marks; a managed session's question, plan review or permission request is never a row (NO-DIRECT-TO-USER, 2026-11-30, ASK-NODIRECT-UI-01; a card whose kind is not 'question' draws nothing, ASK-PILE-EP-02); in Chromium the jump scrolls the next row into view inside the pile, and the growing answer box (2 → 4 lines, then it scrolls; overlay thumb only when it overflows and is hovered or scrolling); the whole panel decides (auto-send only when every question row of every own card is marked, focus to the panel's first unmarked row, a card arriving mid-answer keeps the marks, one POST per card at once, a lone row sends at once, Skip's shape whatever the draft, nothing pre-selected; in Chromium a card arriving mid-answer); the merged send (2026-11-30: every own card in ONE POST `{cards}` once every own row is marked or from the footer with only the marks so far; Undo / 撤销 on a marked unsent row; marks kept across re-render, arrivals, a frame without a manager and a reload; a refused send keeps the marks and shows once beside the footer; regressions B1–B3); returned answers (a card back with returnedAnswers shows its rows marked and one footer press re-sends them; an Undo stays undone for the same returnedAt, a new one marks again) and the batch refusal text (en / zh, then the reason); multi-choice questions (fix-ask-user-multiselect, 2026-12-01: checkboxes in role="group" vs radios in role="radiogroup", selected in ticking order, Confirm disabled at 0 ticked and again after unticking to 0, text with 0 / 2 ticked, Skip with boxes ticked: ASK-MULTI-*) | ASK-QUESTIONS-*, ASK-MULTI-*, ASK-ROWS-*, ASK-PILE-*, ASK-WITHDRAW-UI-*, ASK-BATCH-*, ASK-BOX-*, ASK-PANEL-*, ASK-MERGED-*, ASK-RETURNED-*, ASK-REFUSAL-*, ASK-NODIRECT-UI-01 | 119 |
| `page.test.mjs` | [page/](<page/README.md>) | fishball-page's LITE guards in a real browser: shortcut remapping, launchers kept out of reach, the return to the manager | LITE-*, B3-* | 36 |
| `pairing.test.mjs` | [pairing/](<pairing/README.md>) | the pure pairing view model; the Node row registers no pairing route | PAIR-* | 68 |
| `recommended.test.mjs` | [recommended/](<recommended/README.md>) | the Fishball Recommended tab: data, the `plugins.tab` seam, Install, presence | TC-20…34, RV-01…10 | 65 |
| `stream.test.mjs` | [stream/](<stream/README.md>) | stream health of the ask cards; the ask-card time in the UI language | HEALTH-*, TIME-DT-01 | 16 |

[guards/](<guards/README.md>) has no entry file: its old rows observe fishball-core's guard report with
fishball-ui present, so they are integration rows.

## Regression rows

The contrast fixes (UI-FIX-F, RESHOOT fix 1) predate fishball-ui's move under `packages/core/ui`
(117cb2a2), so `--against` cannot reach them; the base-commit measurement is in
[contrast/](<contrast/README.md>).

## Not here

Rows that need fishball-core (or fishball-taskboard) beside fishball-ui are listed in each area README
and run in the integration packages: [`integration-page-stream`](<../../../integration-page-stream/>),
[`integration-release`](<../../../integration-release/>) and
[`integration-amenities`](<../../../integration-amenities/README.md>). What the old `test/` tree covered
is in [docs/testing/inventory/fishball-ui.md](<../../../../docs/testing/inventory/fishball-ui.md>).
