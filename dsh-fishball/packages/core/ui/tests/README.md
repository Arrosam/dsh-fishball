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
| `acceptance-task-review-waiting.test.mjs` | — | a contributed task review is a Review entry of the question deck beside the questions (fishball.waiting.row slot), none in another conversation, withdrawn by a frame (live deck page) | TBPICK-PANEL-ST | 1 |
| `brand.test.mjs` | [brand/](<brand/README.md>) | the sidebar brand row: mark, wordmark, states, the manager-session button, accessible names, slot faults, the reply avatar | BRAND-*, LOGO-FIX, AVATAR-* | 103 |
| `connections.test.mjs` | [connections/](<connections/README.md>) | the page's one live connection, whatever readers are mounted; demultiplexing, health, Reconnect | CONN-* | 31 |
| `contrast.test.mjs` | [contrast/](<contrast/README.md>) | WCAG contrast of the question deck's composer-copy placeholder (en/zh) and the closed pile's count, light and dark, on the live deck page; DSH tokens only (deck elements and the sidebar target list); the default-placeholder control | DECK-CONTRAST-*, UIFF-TOKENS-EP-01, UIFF-ORACLE-CTRL-01 | 14 |
| `host-binding.test.mjs` | [host/](<host/binding-cases.mjs>): the Node row binds through `FISHBALL_HOST`'s apiVersion | HOST-BIND-* | 2 |
| `model-dialog.test.mjs` | [model-dialog/](<model-dialog/README.md>) | absence of the legacy picker, the sidebar DSH targets and their actions, no target permission card (R5), running sessions | MODEL-REMOVED-*, TGT-VIEW/SB/DOCK/ASK-*, SES-VIEW/SB-* | 210 |
| `package.test.mjs` | [package/](<package/README.md>) | manifests and shipped specifiers, the part loader, fishball-page's navigation, the narrow bar and sheet; fishball-page hides connector event batches and the pending-requests reminder from the chat (R4, hidden-input-cases.mjs) | UI-*, EFIX3-UI-GUARD-01, FRAME-READY, UIPF-NAV-*, MULTI-NAV/BAR/SHEET/DRAWER-*, R3B-07, NARROW-*, LOGO-FIX, SHOT-TARGET-URL-*, HIDE-* | 98 |
| `page.test.mjs` | [page/](<page/README.md>) | fishball-page's LITE guards in a real browser: shortcut remapping, launchers kept out of reach, the return to the manager | LITE-*, B3-* | 36 |
| `pairing.test.mjs` | [pairing/](<pairing/README.md>) | the pure pairing view model; the Node row registers no pairing route | PAIR-* | 68 |
| `question-deck.test.mjs` | — | the question deck (owner-approved design v9, 2026-12-10), black-box in a live Chromium page ([support/deck-live.mjs](<support/deck-live.mjs>): fishball-ui's real entry and asks chunks, DSH's page styles, a minimal `conversation.composer` seat with `renderSlot`, a DOM-keeping test React [support/deck-react.mjs](<support/deck-react.mjs>)); fixtures and words in [support/deck-cards.mjs](<support/deck-cards.mjs>). R1 manager only (frame × session DT, card partitions, the dock and composer registrations); R2 entries, titles (header EP), askedAt order, kinds; R3 the closed pile (count BVA 0/1/99/100, open by click en/zh, arrival dot, conversation switch, ✓ k, in-flight); R4 the window (n / N, ‹ ›, arrivals behind, front content order, open across a reload; the front card's layout (the owner, 2026-12-11): descriptions directly above the question, a short card at the bottom of its scroll area with the free space above (EP incl. images, narrow, a review row), a long card scrolling from its top with nothing cut, the exact fit −1/0/+1 BVA; exit animations play once: answer, Skip, ‹ ›, Send answered, then close ⌄ and reopen → no fling or drop-out copy replays, a fresh answer still flings, the last send's close then a new card); R5 geometry (pairing at 440px content BVA, narrow at 600px, side padding, behind caps, sheet height; the window height (design v5 ①, v4 ④): measured on open, re-measured on a scroll event, window resize, scroll-area or root resize but not on a bare move, rounding and the clamp at 0 BVA, reference top DT, the field reopen sequence, the scroll listener removed on close); R6 the hit area (elementFromPoint and trusted pointer beside, above and on every back tab: lift 0px -6px in 0.18s, no lift or selection from outside, rotation on click); R7 answering (option → composer copy single/multi, Enter / Shift+Enter / IME / blank, drafts across stepping and reload, sessionStorage absent or throwing); R8 sending (wire-mapping DT, one POST grouped by card, Send answered and the sent note, closing, refusal en/zh × reply, stale locks); R9 returned answers; R10 images (marker grammar, size caps, viewer focus/Esc); R11 review rows (slot props, Task review / step chips en/zh, stale, withdrawal) | DECK-* | 141 |
| `recommended.test.mjs` | [recommended/](<recommended/README.md>) | the Fishball Recommended tab: data, the `plugins.tab` seam, Install, presence | TC-20…34, RV-01…10 | 65 |
| `step-review-waiting-row.test.mjs` | — | a procedure step review in front shows the chip "Review stage n/N: <step>" and its slot row (live deck page) | TBPS-R-11 | 1 |
| `stream.test.mjs` | [stream/](<stream/README.md>) | stream health of the asks views (the open deck locks and shows the notice; Reconnect; the stream held while the pile or the window is mounted); the ask time in the UI language | HEALTH-*, TIME-DT-01 | 13 |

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
