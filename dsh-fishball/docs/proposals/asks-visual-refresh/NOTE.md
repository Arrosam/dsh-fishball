# "Waiting for you" panel — visual refresh (proposal, mock only)

Static mock: [index.html](index.html) (open through any static server, for example
`python3 -m http.server` in this folder). The proposal's CSS is [asks.css](asks.css). It reads
only DSH alias tokens, mirrored for the mock in [tokens.css](tokens.css) (DSH 0.2.2-rc.3,
dsh-client-ui-theme). [mock.css](mock.css) and [mock.js](mock.js) are page chrome and demo
behaviour only. No product code changes.

Screenshots (dark left, light right): [collapsed](screenshots/collapsed.png),
[open-rows](screenshots/open-rows.png), [question-card](screenshots/question-card.png),
[permission](screenshots/permission.png), [plan-review](screenshots/plan-review.png),
[textbox](screenshots/textbox.png), [answered](screenshots/answered.png),
[overview](screenshots/overview.png) (all states on one page).

## Intent

The panel should read as **a sibling of the composer**, not a banner pasted above it. DSH
already has a language for "the agent needs you": the composer-width card with
`radius-xl`, `input-major` fill and `elevation-panel` (QuestionComposer and ApprovalPanel).
ApprovalPanel already pairs that card with an amber edge. The panel adopts that shape and keeps
the amber as the one signal colour. Everything inside is neutral DSH ink, so the amber keeps its
meaning.

## Type

- One size step per role, all DSH font tokens: heading `xs-strong-13`. Row title `xs-13`, with
  the session in tertiary ink and the title in primary ink weight 500, so the eye lands on
  *what* is asked and *who* asks fades back. Question `s-strong-14` (the only 14px text, the
  thing to answer). Option label `xs-strong-13` and description `xxs-12` tertiary. Meta and
  hints `xxs-12`.
- The count uses `tabular-nums` so it does not jitter as rows settle.
- Monospace only where the text is code (permission arguments, inline `code` in a plan).
  Plans render as prose, because a plan is read, not parsed. Today the whole plan is in a
  monospace `<pre>`.

## Spacing and shape

- A 4px grid. Rows are a fixed 36px (today they are sized by padding and line height, about 35px), and the heading is 40px.
- One text column: the content of an open row starts at 36px (12px inset + 16px glyph + 8px
  gap). Question, options, box and actions all hang from that line. Hairlines between rows
  start at the same column, so the glyph column stays clean (macOS list style).
- Radii nest: panel `xl` 20, an open row and the text box `md` 12, options, sheets and
  buttons `sm` 8, tags and indicators `xs` 4. Today it is `lg` 16 with square rows.
- An open row is an inset tile (4px margin, 4% ink wash) instead of a full-bleed block, so
  open and folded rows are clearly different at a glance.

## Colour

- **Amber.** One token, `state-warn-primary`, used four ways: a 1px frame (today 1.5px), a 3px
  16% halo that carries the attention without a heavy line, a 9% wash on the heading (replaces
  the solid `warn-tertiary` fill, which was muddy brown in dark), and the beacon dot. All four
  are `color-mix` of the same token, so they cannot drift apart between themes.
- **Count.** A 24% amber pill with primary ink, legible in both themes. Today it is a solid
  amber-500 badge with dark static ink: loud, and the only fixed-ink element in the panel.
- **Status.** Green `state-success-primary` only for a settled answer (a check glyph and the
  footer progress pips). Nothing else is coloured.
- **Actions.** DSH Button `sm` exactly: primary = brand ink fill (black in light, white in
  dark), Reject and footer Send answer = outline (l3 hairline), Skip = ghost. Destructive red
  is not used for Reject: rejecting a permission is routine, not dangerous.
- **Placeholder.** Keeps today's UI-FIX-F choice (`label-secondary`, opacity 1), which passes
  AA on the box fill in both themes.

## States

| Element | States |
| --- | --- |
| Panel | folded (default) · open · arrived (beacon rings twice) · stale (DSH StreamNotice, unchanged) |
| Folded heading | beacon · "Waiting for you" · count · **peek**: the waiting titles in one quiet ellipsised line |
| Row glyph | ○ pending · ◉ current (open) · ✓ answered (green, pop-in) · ⊘ skipped (dashed ring) · shield = permission · bubble = managed question · page = plan review |
| Answered row (batch) | title drops to secondary ink, the given answer shows on the right in tertiary |
| Option | rest · hover (interactive hover) · selected (hover fill + l2 hairline, filled number or checkbox in inverted ink) |
| Text box | 1 line → grows to 4 → scrolls · overlay thumb hidden → shown while scrolling (fades out 900ms later) → 7px wide on hover |
| Buttons | DSH Button rest, hover, disabled (40%) · Approve disabled while feedback is typed (hint text says why) |
| Batch footer | progress pips per question · "n of N answered · sends by itself once all are answered" · outline Send answer (sends what is given so far) |

The per-row "Next: Return date" hint shows where *jump to the first unanswered question* will
go. The beacon, peek and row glyphs work with no count badge on rows.

## Motion

One curve, `cubic-bezier(.2,.8,.2,1)` (fast out, soft settle), and two durations: 120ms for
colour and hover, 220ms for folding. The pile and the rows fold with the same
`grid-template-rows: 0fr → 1fr` technique, so height animates without measuring. The chevron
rotates on the same 220ms. A new arrival while folded rings the beacon twice (800ms each).
This replaces today's 1.6s whole-heading tint, so it is noticed in peripheral vision without
repainting the whole bar. An answered glyph pops in (260ms) as the card moves to the next
question. Under `prefers-reduced-motion` all motion stops, and an arrival becomes a steady
18% amber heading tint, as today.

## The answered bubble

Today the user bubble shows the raw lines "Answered: Q → A". Proposal: render the same message
as a small definition list in the DSH user bubble: a check + "Answered N questions" caption,
then one row per question (question `xxs-12` secondary, answer `s-strong-14` primary), with
hairlines between rows. Skipped answers show as italic tertiary "Skipped". The model's text
(`Answered: … → …` plus the envelope) is unchanged. Only fishball-page's envelope rule would
draw it differently.

## What changes vs today

| Today | Proposal |
| --- | --- |
| 1.5px amber border, radius-lg 16, layer-1 fill | 1px amber + 3px amber halo, radius-xl 20, input-major fill + elevation-panel (matches the composer) |
| Solid warn-tertiary heading (brown in dark) | 9% amber wash; hover 14% |
| Solid amber-500 count badge, static dark ink | Soft amber pill, theme ink, tabular numbers |
| Folded heading: title + count only | + beacon dot + peek of the waiting titles |
| Rows: "Fishball · Drink" in one ink, full-bleed hairlines | Status glyph, two-ink title, inset hairlines, 36px rows |
| Open row: full-bleed body, Tag + "From:" line | Inset tile, kind tag (amber for permissions), source · session · time on one meta line |
| Native radios and checkboxes | DSH QuestionComposer option rows (number seat / 14px checkbox, selected fill) |
| 2-row resizable textarea, native scrollbar | Auto-grow 1–4 lines, no resize handle, overlay thumb on scroll/hover |
| Plan in monospace `<pre>` | Plan as prose in a quiet sheet, code stays monospace |
| Reason as "The session's reason: …" paragraph | Labelled quote with a 2px rule |
| Answered bubble: plain "Answered: …" lines | Question → answer list with a check caption |

Unchanged on purpose: folded by default (sessionStorage memory), one line per question, no
per-row count, Send answer + Skip on one line, Allow once / Reject and Approve / Reject
wording (en and zh), the 45vh cap, the stale-stream notice, focus rings
(`focus-ring-width`, business-primary), and every `data-fishball-*` hook.

## Notes for implementation (later, not in this branch)

- Every value above is a DSH token or a `color-mix` of one. New constants (`--fb-indent`,
  curve, durations, halo %, wash %) belong in `ASKS_UI` per the coding rules.
- The overlay thumb needs about 20 lines of JS (scroll ratio → thumb transform, a 900ms hide
  timer). The mock's [mock.js](mock.js) shows the idea, and the textarea hides its native bar
  with `scrollbar-width:none` / `::-webkit-scrollbar{display:none}`.
- `grid-template-rows` fold transitions need the body to stay mounted while it folds. Rows
  already stay mounted (drafts survive folding), and rows unmount their controls only for
  the tab order, which `inert` on a folded body can handle instead.
