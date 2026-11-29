# "Waiting for you" panel — visual refresh

**Status: approved revision 2, implemented in 6315faad with the user's two changes** (DESIGN.md "Answer in the pile"). The count uses secondary ink, not tertiary, so it reaches 4.5:1 in both themes (02ff5e14). The batch footer shows progress pips and "Send answered questions", with no explanatory text. The code in `packages/core/ui/client.asks.js` wins where this note differs. The rest of this note is the review record of the mock.

Revision 2, after the user's review of revision 1. Static mock: [index.html](index.html) (open
through any static server, for example `python3 -m http.server` in this folder, then
`index.html` or `index.html?only=<section id>`). The proposal's CSS is [asks.css](asks.css).
It reads only DSH alias tokens, mirrored for the mock in [tokens.css](tokens.css) (DSH
0.2.2-rc.3, dsh-client-ui-theme). [mock.css](mock.css) (a stand-in chat column) and
[mock.js](mock.js) (auto-grow, overlay thumb, folding, option picking) are page chrome only.
The mock itself changed no product code.

Screenshots (dark left, light right): [collapsed](screenshots/collapsed.png),
[open-rows](screenshots/open-rows.png), [question-card](screenshots/question-card.png) (multi
select), [single-select](screenshots/single-select.png), [permission](screenshots/permission.png),
[plan-review](screenshots/plan-review.png), [textbox](screenshots/textbox.png),
[answered](screenshots/answered.png), [overview](screenshots/overview.png) (all states on one
page).

## Revision 2: what the review asked and what changed

| Feedback | Change |
| --- | --- |
| 1. The folded panel still has a strip of empty space below it | The folding wrapper no longer has padding of its own. A `0fr` grid track shrinks content to zero but never padding, and the rows' 4px padding sat on the folding item itself. Now the wrapper is bare, the rows' padding sits one level inside it, and the folded body is `visibility:hidden`. Folded, the panel is exactly the 40px heading plus its 1px frame (42px measured). |
| 2. It doesn't look natural enough | Everything coloured except the amber frame and dot is gone (see *Natural fit* below). |
| 3. The empty answer box is too short | `min-height` = 2 lines (2 × 20px + 2 × 8px padding = 56px). The box keeps that height while the text fits, grows line by line to 4 lines (96px), then scrolls inside under the overlay thumb. |
| 4. Remove checkboxes and radio markers | No marker at all. Each option is a bordered box, and a picked option is that box in DSH's choice blue. The subtitle says **Pick one** or **Pick any**. |
| 5. No "Next: …" line under a question | Removed. Jumping to the first unanswered question is behaviour, so it needs no label. The row glyphs (○ waiting, ◉ open, ✓ answered) already show where you are. |

## Natural fit (the main visual change in revision 2)

Revision 1 still looked like a widget on top of DSH: an amber halo, an amber-tinted heading
band, a pill badge, open rows as shaded tiles inside the panel, and number chips beside the
options. Revision 2 removes each of these, so the panel reads like DSH's own input surfaces:

- **Surface.** The composer's fill (`input-major`) and `elevation-panel` shadow. The radius is
  `lg` 16, one step below the composer's `xl` 20: the dock sits 16px inside the composer's
  edges (DSH's dock inset, reproduced in the mock), so the two corners read as concentric.
  It no longer competes with the composer as a second 20px card.
- **Attention = the frame and the dot only.** A 1px `warn-primary` frame (today 1.5px) and a 7px
  amber dot before "Waiting for you". No halo, and the heading has no fill, so the heading is the
  same surface as the rows, with a hairline below it when open.
- **Count** in plain tertiary text ("Waiting for you  6"), the way DSH writes counts in its
  sidebars and menus. There is no badge.
- **Open row = no tile.** An open question hangs from the same text column as the row titles
  (40px: 12px inset, 20px glyph seat, 8px gap), on the panel surface. Separation comes from
  space and hairlines, not from nested fills.
- **Meta line** is plain text: kind · source DSH · session, with the time on the right. Only the
  word "Permission" is in amber label ink. The kind chip is gone.
- **Reason** is a small label over plain secondary text, with no quote rule.

## Options without markers

- Rest: an 8px-radius box with an l3 hairline. Label `xs-13` primary, description `xxs-12`
  tertiary.
- Hover: `interactive-bg-hover` fill and an l4 hairline.
- **Picked:** three cues at once, so it survives either theme and low-contrast screens:
  1. a 1px edge in `state-business-primary` (DSH blue: links, focus, the send button);
  2. a 10% wash of the same blue;
  3. the label in weight 500, and the description lifted from tertiary to secondary ink.

  Blue, not amber: amber already means "waiting for you", and a picked answer is a choice, not
  a warning.
- **Single vs multi.** The subtitle under the question starts with **Pick one** or **Pick any**
  (500 weight, then any detail after a dot). The box looks the same for both kinds of question.
  Single select replaces the pick, multi select toggles it. The native `radio` / `checkbox`
  input still fills each box (transparent), so keyboard, `aria-checked` and group semantics
  are unchanged. The group carries `role="radiogroup"` or `group` and the same "Pick one/any"
  label for screen readers.
- Contrast, computed from the token values: the picked edge is 6.0:1 against the panel surface in
  dark and 4.2:1 in light, both past the 3:1 non-text minimum (WCAG 1.4.11). An unpicked box's
  hairline is only 1.7:1 / 1.3:1, so picked vs unpicked differ clearly in edge as well as fill
  and weight. Label text on the picked wash is 11.1:1 (dark) and 16.7:1 (light).

## Type

- DSH font tokens only:
  - Heading `xs-strong-13`.
  - Row title `xs-13`: the session in tertiary ink, the title in primary ink at weight 500.
  - Question `s-strong-14`, the one 14px line, the thing to answer.
  - Subtitle, meta and hints `xxs-12`.
- `tabular-nums` on the count and times.
- Monospace only for code (permission arguments, inline `code` in a plan). Plans read as prose.

## Spacing and shape

- A 4px grid: heading 40px, rows 36px, 12px between the blocks of an open question, 6px between
  options, 44px footer.
- One text column at 40px: everything in an open row starts there, and the row hairlines start
  there too, so the glyph column stays clean.
- Radii: panel `lg` 16, options, text box, sheets and buttons `sm` 8. Nothing else is rounded.

## Colour

| Role | Token |
| --- | --- |
| Waiting (frame, dot, the "Permission" word) | `state-warn-primary`, `state-warn-label` |
| Picked option | `state-business-primary` edge + 10% wash |
| Answered (row check, footer pips) | `state-success-primary` |
| Actions | DSH Button `sm`: primary = brand ink fill; outline = l3 hairline (Reject, footer Send answer); ghost = Skip |
| Text box | `bg-layer-3` fill, l4 hairline; placeholder `label-secondary` (today's UI-FIX-F contrast choice) |
| Everything else | label primary / secondary / tertiary and the l2–l4 borders |

## States

| Element | States |
| --- | --- |
| Panel | folded (default, 42px) · open · arrived (the dot rings twice) · stale (DSH StreamNotice, unchanged) |
| Folded heading | dot · "Waiting for you" · count · peek of the waiting titles (one ellipsised line) |
| Row glyph | ○ waiting · ◉ open · ✓ answered (green, pop-in) · ⊘ skipped · shield = permission · bubble = managed question · page = plan review |
| Answered row (batch) | title drops to secondary ink, the given answer on the right in tertiary |
| Option | rest · hover · picked (blue edge, wash, 500 weight) · focus ring (business blue, 2px offset) |
| Text box | empty = 2 lines · grows to 4 · scrolls · overlay thumb: hidden → shown while scrolling (hides 900ms after) → 7px on hover |
| Buttons | rest · hover · disabled 40% · Approve disabled while feedback is typed (the subtitle says so) |
| Batch footer | progress pips · "n of N answered · sends by itself once all are answered" · outline Send answer (sends what is given so far) |

## Motion

One curve, `cubic-bezier(.2,.8,.2,1)`, and two durations: 120ms for colour and hover, 220ms
for folding. The pile and the rows fold with the same `grid-template-rows: 0fr → 1fr`. The
body's `visibility` switches at the end of a fold, so a folded body is out of the tab order
without unmounting the drafts. The chevron turns on the same 220ms. An arrival while folded
rings the dot twice (800ms each), replacing today's 1.6s whole-heading tint. An answered
glyph pops in (260ms) as the card moves on to the next unanswered question. Under
`prefers-reduced-motion`, motion stops and an arrival is a steady 14% amber heading tint.

## The answered bubble

The same message renders in DSH's user bubble as:
- a check + "Answered N questions" caption;
- then each question (`xxs-12` secondary) with its answer (`s-strong-14` primary) below;
- "Skipped" in tertiary ink.

The model's text (`Answered: … → …` plus the envelope) is unchanged. Only fishball-page's
envelope rule would draw it differently.

## What changes vs today

| Today | Proposal |
| --- | --- |
| 1.5px amber border, radius 16, layer-1 fill | 1px amber frame, radius 16, the composer's fill and panel shadow |
| Solid warn-tertiary heading (brown in dark) | No heading fill; amber dot; hover = DSH hover fill |
| Solid amber-500 count badge, static dark ink | Plain tertiary count, tabular numbers |
| Folded: title + badge | Dot + title + count + peek of the waiting titles; exactly one line tall |
| Rows: "Fishball · Drink" in one ink, full-bleed hairlines | Status glyph, two-ink title, hairlines from the text column, 36px rows |
| Open row: Tag + "From:" line, full-bleed body | Plain meta line, body hangs from the text column, no inner tile |
| Native radios and checkboxes | No markers: bordered option boxes, picked = blue edge + wash + weight; "Pick one / Pick any" subtitle |
| 2-row resizable textarea, native scrollbar | 2-line floor, grows to 4, no resize handle, overlay thumb |
| Plan in a monospace `<pre>` | Plan as prose in a quiet sheet, code stays monospace |
| Answered bubble: plain "Answered: …" lines | Question → answer list with a check caption |

Unchanged on purpose: folded by default (sessionStorage memory), one line per question, no
per-row count, Send answer + Skip on one line, Allow once / Reject and Approve / Reject
wording (en and zh), the 45vh cap, the stale-stream notice, focus rings, and every
`data-fishball-*` hook.

## Notes for implementation (later, not in this branch)

- New constants (`--fb-indent`, curve, durations, the 10% pick wash, the 2- and 4-line limits)
  belong in `ASKS_UI` per the coding rules. Every colour is a DSH token or a `color-mix` of one.
- "Pick one / Pick any" needs two new locale keys (en and zh) beside `question.custom`.
- The overlay thumb is about 20 lines of JS (scroll ratio → thumb transform, a 900ms hide timer).
  [mock.js](mock.js) shows the idea. The textarea hides its native bar with
  `scrollbar-width:none` / `::-webkit-scrollbar{display:none}`.
- Today the rows unmount their controls when folded (to drop them from the tab order). The
  `visibility` switch above does the same while keeping the body mounted, which the fold
  transition needs.
