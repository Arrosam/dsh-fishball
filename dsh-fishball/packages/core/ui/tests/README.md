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
| `model-dialog.test.mjs` | [model-dialog/](<model-dialog/README.md>) | absence of the legacy picker, the sidebar DSH targets and their actions, no target permission card (R5), running sessions | MODEL-REMOVED-*, TGT-VIEW/SB/DOCK/ASK-*, SES-VIEW/SB-* | 210 |
| `package.test.mjs` | [package/](<package/README.md>) | manifests and shipped specifiers, the part loader, fishball-page's navigation, the narrow bar and sheet; fishball-page hides connector event batches and the pending-requests reminder from the chat (R4, hidden-input-cases.mjs) | UI-*, EFIX3-UI-GUARD-01, FRAME-READY, UIPF-NAV-*, MULTI-NAV/BAR/SHEET/DRAWER-*, R3B-07, NARROW-*, LOGO-FIX, SHOT-TARGET-URL-*, HIDE-* | 98 |
| `question-cards.test.mjs` | — | manager-only question cards and the Waiting for you pile: one-line rows that start collapsed (a lone contributed review row starts expanded until a second row arrives; a question the user opened stays open, ASK-ROWS-ST-03/-04), collapse/expand, the folding pile and its arrival mark, withdrawn rows, settling; a managed session's question, plan review or permission request is never a row (NO-DIRECT-TO-USER, 2026-11-30, ASK-NODIRECT-UI-01; a card whose kind is not 'question' draws nothing, ASK-PILE-EP-02); the approving option's marker (ASK-APPROVES-*); answering through DSH's composer (the owner, 2026-12-09, ASK-COMPOSER-*): an opened question takes the whole page (`data-fishball-asks-full`) and quotes itself into the draft, closing clears only a bare quote, an option press only types its label (after ", " when the draft already holds an answer), review rows open in place, no Confirm / Skip / Send; the quote as DSH's draft holds it (the owner, 2026-12-10): "> " lines, one space, the user's text on the same line, found without a second insertQuote, typed at the draft's end (the owner, 2026-12-10: in DSH's detect coordinates, every chip one character; a collapsed capture types at the end computed from the draft, since DSH's caret is stale after insertText — the double reports that stale caret and consecutive presses stay in order, ASK-COMPOSER-ST-05; it rewrites the last character with itself + the text when the draft ends in plain text — not an empty draft, this or another quote, or a reference chip; a selection types at its own end and is never replaced), re-quoted only when really gone (nothing typed if that fails), never confused with a prefix-sharing question; a sent answer advances the page (the owner, 2026-12-10, ASK-SEND-*): DSH's accepted send of the open question's quote (useInput phase 'sending', then 'plain' with the draft cleared, either order) marks the row `data-fishball-ask-sent` and opens and quotes the next pending question (same card first, else the first other card's, else none open); a refused send, a refused-then-edited draft, a send without the quote and slash-command phases count nothing; the open question leaving the pile advances by the same rule; the pile never sends. The marks, batched / merged sends, answer box, returned answers, refusals and radio / checkbox rows of the removed design are retired (see the file's header) | ASK-QUESTIONS-*, ASK-ROWS-*, ASK-PILE-*, ASK-WITHDRAW-UI-01, ASK-NODIRECT-UI-01, ASK-FILLER-EP-03, ASK-APPROVES-*, ASK-COMPOSER-*, ASK-SEND-* | 114 |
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
