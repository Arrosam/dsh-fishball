# Project self-drawn icon and colour (task t_c2c8b057)

Owner-approved design: branch `design/project-icon` @ 6c8460aef, `docs/design/project-icon/README.md`.
This file is the implementation contract shared by the taskboard, core, fishball-ui/fishball-page and the connector.

## Decisions (owner)
- Monochrome outline + four-colour palette: `blue | amber | violet | mint`.
- Replacing the icon without `color` keeps the existing colour; the first call without `color` stores no colour (no custom background).
- Picking a built-in icon from the board clears the self-drawn icon and its colour.
- Main's self-drawn icon is a candidate for the main session's appearance (core's Settings → General, `docs/design/main-session-appearance`):
  it shows only while the owner's chosen icon is the drawing (or, before the owner has saved a choice, while one exists). A later
  drawing only updates the candidate; it never changes a chosen icon or theme colour. (Superseded: the drawing taking priority over
  the retired Logo setting.)

## Tool `set_project_icon({svg, color?})`
- Mounted for main (pinned to `p_default`) and for each Project session (its trusted `identity.projectId`). Never for task sessions. No target-id argument.
- `svg: null` (task t_1b0af88f) removes the drawing and its colour: the same clear as picking a built-in icon ("Clearing" below),
  so the stored built-in `icon` shows again and a drawing advances `iconRevision`; with no drawing stored it changes nothing.
  `color` must then be absent (`invalid_color`, `field` `color`): a colour is only ever stored with a drawing.
- Success: `{ok:true, projectId, revision, color}` (`color` is the stored key or null; `revision` 0 when never drawn).
- Failure: `{ok:false, code, field}`; codes `invalid_svg`, `too_large`, `invalid_color`, `forbidden`, `write_failed`. The SVG text is never echoed; a refusal changes nothing and publishes nothing.
- An argument other than `svg` and `color` is refused with the board's shared argument-shape code `invalid-input` (`field` = that
  argument), as every taskboard tool refuses an unknown argument; it is checked first, before the SVG. This sixth code is intentional:
  it is not an icon outcome, so it keeps the board's own spelling.
- Permission: the calling agent must be the setup's agent; the Project must exist, not be claimed by a deletion, and (Project role) its stored `projectSessionId` must still be the caller's session. Otherwise `forbidden`.

## SVG rules (server, strict)
- UTF-8 ≤ 16384 bytes (`too_large`). One `<svg>` root, optional leading XML declaration in its own grammar only (`<?xml version="1.n"` then optional `encoding="name"`, optional
  `standalone="yes|no"`, in that order, `?>`); no DOCTYPE, entity, comment, CDATA, processing instruction or non-whitespace text.
- Root attributes: `xmlns` (only `http://www.w3.org/2000/svg`), `viewBox` (required; 4 finite numbers, width = height in 1–512), optional `width`/`height` (finite, 1–512), and the paint attributes.
- Children: flat `path | circle | rect | line | polyline | polygon` only (no nesting), 1–64 of them, ≤ 512 path segments and
  polyline/polygon points in total (one cap; `invalid_svg`).
- Paint attributes (root or child): `fill`/`stroke` ∈ `currentColor | none`, `stroke-width` (finite ≥ 0), `stroke-linecap` ∈ `butt|round|square`, `stroke-linejoin` ∈ `miter|round|bevel`, `fill-rule` ∈ `nonzero|evenodd`.
- Anything else is `invalid_svg`: unknown attribute or namespace, `style`, `class`, `id`, `transform`, `on*`, `href`/`xlink:href`, `url(`, `data:`, `<script>`, `<foreignObject>`, animation elements.

## Stored / published shape
The Project record gains three optional fields (legacy records have none):
```
drawnIcon: { viewBox: [minX, minY, size, size], shapes: [{ tag, attrs }] } | absent
iconColor: "blue" | "amber" | "violet" | "mint" | absent
iconRevision: integer ≥ 1 | absent   // +1 per drawing and per clear of one; never reset
```
`shapes[i].tag` is one of the six tags. `attrs` is a flat string map holding only: the tag's geometry
(`path: d`; `circle: cx cy r`; `rect: x y width height [rx ry]`; `line: x1 y1 x2 y2`; `polyline|polygon: points`)
plus always `fill` and `stroke` (resolved from root inheritance; default fill `currentColor`, stroke `none`) and, when given,
`stroke-width`, `stroke-linecap`, `stroke-linejoin`, `fill-rule`. Numbers are canonical JS `String(Number)` strings (digits, `+-.eE`); `d` is re-serialised
from parsed commands (letters `MmLlHhVvCcSsQqTtAaZz`, numbers, spaces). Clients must still whitelist tag, attribute names and
value characters (numbers / `-.,eE ` / path letters / the keyword sets) before creating SVG nodes and must never inject strings as HTML/CSS.

### Transfer bounds
The canonical form can be longer than the submitted text (`1e-6` is stored `0.000001`, implicit path commands are written out),
so the 16384-byte bound on the submitted text does not bound what is stored and published. Each canonical attribute value is
therefore held to 16384 characters as well (`PROJECT_DRAWN.maxValueChars`; over it: `too_large`), the same bound the connector's
identity tool applies (`UI_ICON.maxValueChars`), with the same 64-shape and 512-segment/point caps and non-negative
`r width height rx ry stroke-width`: every drawing the board stores is one the connector accepts. The root
`tests/project-icon-contract.test.mjs` runs shared samples through both sides. A connector that still refuses core's offer is
logged by core (code only, never the icon).

Board/page frame Project entries (`board.projects[]`, frame `projects`) carry `drawnIcon` (or null), `iconColor` (or null) and
`iconRevision` (0 when never set) beside the built-in `icon`.

## Palette (mockup `tones`)
`[seed, lightSurface, lightInk, darkSurface, darkInk]`
- mint `#009579 #c9f2e6 #006452 #123f38 #7fe4c6`
- blue `#3974ed #d8e7ff #2253b6 #1d375e #a7caff`
- amber `#d78017 #ffebca #924700 #513519 #ffce82`
- violet `#8756cb #eddefd #7136af #412858 #dcb3ff`
With a colour: rounded tile in the surface colour, glyph in the ink colour at 2/3 of the seat. Without: no custom background, glyph in the
seat's ordinary label colour. Colour marks identity only (never text, selected rows, bubbles, status or lights).

## Main theme colour
The theme colour is the owner's choice in core's settings (`appearance.color`: Magenta `#EC0A6E`, Coral, Amber, Leaf, Mint, Blue, Violet, Slate
or a Custom hex), independent of the icon. Before the owner saves one it is the current look: the seed of main's drawing colour
(`p_default.iconColor`) when there is one, else Fishball magenta (an owner of the retired DeepSeek logo keeps its blue `#4D6BFE` as a Custom colour). fishball-page publishes it on `<html>` as `--fishball-theme`; it is the
hover tint below (the board root's `--fb-tb-theme`), the brand tag's hard shadow and the fish eye. While the page still waits for the saved look
(`data-fishball-page` on `<html>` without `data-fishball-main-icon`) the tint is DSH's `--dsw-alias-label-tertiary`, so no default colour flashes.

## The board's mark
Main's board header (26px) and the way back to it in a directory (14px) show the main session's look, icon and colour (owner, 2026-12-23), not
`p_default`'s icon, which stays on Default's tile. fishball-page publishes the finished tile on `<html>` (`--fishball-main-avatar-light` / `-dark`);
the board only paints it, so it follows a save, a drawing and the light or dark mode without a request or a rule of its own. While the page waits
for the look the seat is empty at its size; the board's fish shows only where no fishball-page is there. The header of a Project's own board
has that Project's icon in the same seat (with a colour its tile, else bare).

## Clearing (versioned)
- Picking a built-in icon over a drawing (or `set_project_icon` with `svg: null`) clears the drawing and its colour and advances `iconRevision` by one (every drawing and every
  clear takes the next revision; a Project without a drawing keeps its revision).
- The board then publishes main's clear with its revision: `mainIcon.set({drawnIcon: null, iconColor: null, iconRevision})`; core keeps
  and offers it as `identity.set({icon: {drawnIcon: null, iconColor: null, revision}})` and its strip `mainIcon` carries it (drawers
  read a null `drawnIcon` as no icon). `null` (unversioned) is sent only when main never had a drawing or the board detaches.
- Connector states per principal: never set (any revision admitted); icon at r (below r stale, r no-op, above r replaces); cleared by a
  versioned clear at c (only above c admitted, so a replay of the cleared icon is stale; a clear at or below the stored icon is stale);
  cleared by `null` (the removed icon's revision r stays admissible, below r stale), so a restart that republishes the same icon recovers.

## Hover rule (Projects cards and the same family of buttons)
Hover draws no new element, pseudo-element, border, outline, ring, box-shadow or background-image. It mixes the theme colour at 30% into
the button's own background colour: `color-mix(in srgb, var(--fb-tb-theme, #EC0A6E) 30%, <its own background>)` (the button keeps its
radius and border, so the tint follows its exact shape). The Project page avatar's own background is its accent tint, or a coloured
seat's surface (`--fb-tb-seat-surface`).

A Home Project tile is one whole-card button (docs/design/taskboard-project-entry: no in-card change-icon control; the icon is
changed only from the Project page avatar). Its hover face (owner decision, 2026-12-21) mixes the theme colour into its own
background colour: `background: color-mix(in srgb, var(--fb-tb-theme, #EC0A6E) 30%, <tile background>)`, with no
background-image, overlay or other change; the brand accent (`--fb-tb-accent`) is not used for it.

## Main identity to core and the connector
- taskboard → core: `fishballInstance.mainIcon.set({drawnIcon, iconColor, iconRevision} | null)` whenever p_default's three fields change and on
  attach (the board persists them, so a restart republishes). Optional member: an older core without it is skipped.
- core keeps the latest value in memory, adds it to the page stream `strip` frame as `mainIcon` (null when none; `mainIconBoard` says whether a board has `spoken`, is `awaited` or is `absent`, and only the first makes null "no drawing") and offers it to every
  connected target through embed-UI's contributed tool `embed-ui.identity.set` (args `{icon: {drawnIcon, iconColor, revision} | null}`), sent on
  connect, on each tools list and on change, like the `set_access_url` offer. The tool is withheld from the model. A connector whose
  schema also takes `appearance` gets main's resolved look with it, and then the drawing only while it is the icon the owner chose, with
  `iconColor` null (fishball-core contracts/README.md "Main identity"); clears keep their revision.
- connector (embed-UI tool, state): stored per calling principal key in memory; a call whose `revision` is lower than the stored one is refused
  `stale` and changes nothing; disconnect keeps it; clears per "Clearing" below. The UI snapshot carries `icons: {[principalKey]: {drawnIcon, iconColor, revision}}`
  and `appearances: {[principalKey]: {icon, color}}`. `FishballIcon` / `FrameChrome` draw the principal's look, else its icon
  (whitelisted SVG nodes), else the fish.
