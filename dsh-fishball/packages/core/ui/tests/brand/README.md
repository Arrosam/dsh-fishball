# fishball-ui.brand: Fishball's brand in DSH's sidebar (LOGO-BUTTON, LOGO-FIX, the reply avatar, FOOTER-LOGO)

Requirement: LOGO-BUTTON (take 2, relayed 2026-11-19). On the Fishball page (the hosted child DSH
page, `<html data-fishball-page>`), fishball-ui fills DSH's `sidebar.brand.mark` and
`sidebar.brand.name` slots at priority -1 (the V1 mechanism), so the top-left of DSH's sidebar is
Fishball's brand. The page accepts the dependency on DSH's shell. Levels: component rows run
fishball-ui's real client and chunks alone in fishball-test-helpers' scripted DSH page over a scripted DSH
shell (`../support/brand-shell.mjs`, its words in `../support/brand.mjs`); the New Session rows run
fishball-page's real hiding over a scripted shell document (`hide.mjs`, over `../support/nav-page.mjs`);
the typography, accent, motion and avatar rows resolve computed CSS in headless Chromium (`motion.mjs`,
skipped where no Chromium exists); the LOGO-FIX rows drive the brand part's slot faults (`faults.mjs`, over
the current DSH's real renderer `SlotRegistry`) and trusted input on the native wide button in LITE's
browser environment (`native.mjs`, `../support/lite-env.mjs`). The settings and status rows are
fishball-core's. Entry file: `../brand.test.mjs`.

> **Re-baseline: main-session appearance (the lead, 2026-12-21).** The Fishball / DeepSeek Logo theme is removed
> (the "Sidebar logo" card, DSH's whale `FishLogo` in the mark, the main row and the reply avatar, the DeepSeek blue
> accent and pill, the whale's 'swim', `data-fishball-logo-theme`, `<html data-fishball-page-brand>`). Core's form
> `fishball-core` now stores `appearance: {icon, color}`; the brand, the main row and the reply avatar show
> appearanceLookOf(appearanceChoiceOf(form value, main's drawing candidate)). Rows that ran per theme now run per stored
> setting — nothing stored (the fish, magenta #EC0A6E) and the legacy `brandStyle: 'deepseek'` (the fish, #4D6BFE, never
> the whale) — and assert the theme hook is gone; BRAND-EP-02 deepseek, BRAND-ST-07, BRAND-DT-02, BRAND-EP-10 and
> BRAND-MOTION-02 are rewritten to their counterparts (legacy fish, live appearance, strip brandStyle ignored, accent
> shadow with the pill still #D40063, the same wag). The mark is a 24px tile `[data-fishball-logo-tile]` with a 16px
> glyph. The tables below that still name the themes describe the original requirement; the rows follow the re-baseline.
> Since 2026-12-22 the strip frame carries no `brandStyle` at all; BRAND-DT-02 keeps pinning that a stray one is ignored.
> The appearance's own rows are in [../main-appearance/](<../main-appearance/README.md>).

## Use Cases

| UC | Use case | Actor | Main flow | Alternatives / exceptions |
| --- | --- | --- | --- | --- |
| BRAND-UC-01 | See Fishball's brand on the Fishball page | Visitor | 1. The Fishball page is open (the page root mark). 2. The wide brand row shows a 24px mark, the wordmark FISHBALL and the small tag Deepseek Harness beneath, with a status text and light. 3. The mark theme follows the strip frame's `brandStyle`: Fishball's fish (V1's, magenta eye `#EC0A6E`), or DSH's own whale mark, the primitives' `FishLogo` at the mark's size (the mark DSH's official brand plugin puts in `sidebar.brand.mark`). Both keep the wordmark and tag. 4. The accent (tag shadow, count pill) is magenta for Fishball and DeepSeek blue `#4D6BFE` for DeepSeek, whose pill is a darkened blue at 4.5:1 or more under its white text (user, 2026-11-20). (BRAND-EP-01/02/03/08/09/10) | A1 no page root: both slots unregister and the shell is unchanged. A2 unknown/absent `brandStyle`: Fishball. A3 the shell's own fallback is replaced at priority -1. |
| BRAND-UC-02 | See the state | Visitor | 1. The asks frame names the manager and its cards; the sessions list says whether it runs; the strip frame says core is on. 2. Connected-idle: Connected. Working: Working and the fish wags / whale swims. Needs attention: Waiting for you (n), badge n. Offline: Offline, error-like light. (BRAND-DT-01, BRAND-BVA-01, BRAND-ST-01…06) | A1 the asks stream not live, core off, or no manager: Offline. A2 the strip stream alone stale/closed: still connected (the asks stream is the link). A3 reduced-motion preference: static. |
| BRAND-UC-03 | Open the one manager session | Visitor | 1. Mouse click, Enter or Space on the wide brand button. 2. `uiWorkspace.openSession(managerId)` opens/focuses the one manager session; the shell's own New Session handler does not run. (BRAND-DT-03…06) | A1 no manager id known: nothing happens, no new session. E1 the rail toggle keeps its own name/click and is never hijacked. A2 no ensure POST is ever sent by the logo. |
| BRAND-UC-04 | Keep the shell's accessible names correct | Visitor | 1. The shell's brand button initially carries the sidebar's localized `session.new.label`. 2. The brand occupant makes the accessible name exactly Fishball and keeps it after every shell rerender; the status goes in the description, not the name. (BRAND-ST-08/09, BRAND-DT-01) | A1 teardown restores the previous label and description. |
| BRAND-UC-05 | Keep the real New Session button hidden | Owner | 1. fishball-page hides the shell's New Session button by matching its localized aria-label. 2. While the wide native button still offers New Session, fail closed. The mounted Fishball manager button is visible; the actual New Session action stays hidden. The rail toggle retains Open sidebar. (BRAND-NS-01, BRAND-NS-02) | A1 after the logo mounts. A2 after the shell replaces both controls. A3 en and zh. |
| BRAND-UC-06 | Choose the logo theme in core's settings | Owner | 1. Core's settings page shows one plain two-option control, `[data-fishball-brand-style]`, labelled Fishball / DeepSeek. 2. The choice writes core's top-level `brandStyle` through the config form; the selected option reflects the form snapshot. 3. Core's status snapshot carries `brand: {style}` and the strip frame carries it as `brandStyle`. (BRAND-SET-EP-01/02, BRAND-SET-UC-01, BRAND-STATUS-*) | A1 absent or unknown stored value: Fishball. E1 the write refused or rejected: a visible failure. A2 a recompose after the write reads the new choice. |
| BRAND-UC-07 | Unmount cleanly | Runtime | 1. The brand part unmounts: observers disconnect, listeners go, streams close, styles are removed, the shell's previous aria-label/aria-description return. 2. The page root mark goes away: the two brand slots unregister. (BRAND-TEAR-01/02) | A1 the shell stays; only the brand goes. A2 the observer must not rewrite the shell's label after teardown. |

## Equivalence partitions

| Partition | Classes | Rows |
| --- | --- | --- |
| Logo theme | `fishball` (default) / `deepseek` | BRAND-EP-01, BRAND-EP-02, BRAND-DT-01, BRAND-DT-02 |
| Art | Fishball's fish (own drawing, magenta eye, no FishLogo) / DSH's `FishLogo` primitive (once, no Fishball drawing beside it, no magenta) — the user's change of 2026-11-20 replaced Fishball's own whale | BRAND-EP-02, BRAND-EP-03 |
| Accent | fishball: magenta tag shadow, pill `#D40063` / deepseek: tag shadow in `#4D6BFE`, no magenta, opaque blue pill at >= 4.5:1 under white text; × DSH light / dark | BRAND-EP-10 |
| Wordmark typography | bold (>= 700) and larger than the tag / the tag small | BRAND-EP-09 |
| Shell attributes | `title` = status text / absent; `aria-keyshortcuts` removed while mounted / restored | BRAND-ST-09, BRAND-TEAR-01/02 |
| ask-card state | `open` (pending) / `answered`, `closed`, `voided` (not pending) | BRAND-EP-07, BRAND-BVA-01 |
| page connection (one, since the image-loop fix) | live / stale (CONNECTING) / closed | BRAND-ST-10, BRAND-ST-02 |
| strip topic on a live connection | a strip frame / skipped (no strip frame) / a frame that is null, an array, a string, a number | BRAND-ST-01 |
| core | strip `on:true` / `on:false` | BRAND-ST-03 |
| manager id | a session id / absent / empty | BRAND-ST-04, BRAND-ST-05 |
| sessions list | running true / running false / no entry | BRAND-ST-06 |
| shell control | wide brand button / collapsed rail toggle | BRAND-EP-01, BRAND-EP-06 |
| activation | mouse click / Enter / Space × manager known / no manager; manager known but not listed; manager already shown with a panel open; a held Space (repeat) | BRAND-DT-03…06 |
| UI language | en / zh (`session.new.label` differs; the brand name does not) | BRAND-ST-08, BRAND-NS-01 |
| brand slot anchor | mark-only / name-only / neither | BRAND-NS-02 |
| stored setting | absent / fishball / deepseek / unknown / non-string | BRAND-SET-EP-02, BRAND-STATUS-EP-02 |
| status-dot word | done / ongoing / warning / error | BRAND-DT-01 |
| teardown | brand part unmounted / page root removed | BRAND-TEAR-01, BRAND-TEAR-02 |

## Boundary values

| Boundary | Values | Expected |
| --- | --- | --- |
| Badge count | 0 | no badge; status Connected; state idle |
| | 1 | badge "1"; Waiting for you (1); attention |
| | 99 | badge "99"; Waiting for you (99); attention |
| | 100 | badge "99+"; Waiting for you (99+); attention |
| Brand icon | 24px | fishball: the mark's svg is 24×24 in the wide row and the rail (BRAND-EP-01, BRAND-EP-06); deepseek: `FishLogo` is given `size` 24 in the wide row (BRAND-EP-01) |
| DeepSeek pill contrast | 4.5:1 (WCAG 1.4.3) | the pill fill against its white text is at least 4.5:1; the plain `#4D6BFE` would be 4.33:1 and fails, so the fill must be a darkened blue (BRAND-EP-10) |
| Label overwrites | 0, 1, 2, 3 rerenders | label stays Fishball each time; no observer loop (BRAND-ST-08) |
| Priority | -1 against the shell's 0 | fishball-ui's two slots are -1 (BRAND-EP-04) |
| Empty manager id | `''` | no manager → Offline (BRAND-ST-05; see "Ambiguities") |

## Decision tables

### BRAND-DT-01: state × theme

Conditions: asks stream live, strip frame `on`, manager id, sessions running, open cards. Rows are
run for both themes; the theme only changes the art, never the state.

| # | asks live | strip on | manager | running | open cards | State | Text | Light |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | yes | true | known | false | 0 | `idle` | Connected | done |
| 2 | yes | true | known | true | 0 | `working` | Working | ongoing |
| 3 | yes | true | known | false | 1+ | `attention` | Waiting for you (n) | warning |
| 4 | no | any | any | any | any | `offline` | Offline | error |
| 5 | yes | false | known | any | any | `offline` | Offline | error |
| 6 | yes | true | absent | any | any | `offline` | Offline | error |

"asks live" is the one page connection being live (both views arrive on it since the image-loop fix).
A fault confined to the strip topic alone does not decide: while the connection is live, a skipped strip
topic or a strip frame that is not a strip frame leaves the brand in the row its other facts give, with
its last good strip (BRAND-ST-01). The accessible name is always exactly "Fishball"; the
description is exactly the status text.

### BRAND-DT-02: `brandStyle` in the strip frame

| Frame value | Theme |
| --- | --- |
| `fishball` | fish |
| `deepseek` | DSH's `FishLogo` |
| any other string / `''` / `null` / a number | fish (default) |
| absent | fish (default) |

### BRAND-DT-03: activation

| Control | Manager known | Mouse | Enter | Space | Result |
| --- | --- | --- | --- | --- | --- |
| wide brand button | yes | click | keydown | keydown | `openSession(managerId)` once; shell New Session never runs; native activation prevented |
| wide brand button | no | click | keydown | keydown | nothing (no openSession, no new session) |
| rail toggle button | any | click | — | — | the shell's toggle runs; no openSession |

### BRAND-DT-04: manager known but not yet listed

| First `openSession` | Sessions list later carries the id | Expected |
| --- | --- | --- |
| rejects `unknown session` | yes | the click is consumed; no session/POST; exactly one retry, which succeeds |
| resolves | n/a | one attempt, no retry |

### BRAND-DT-05: activation when the manager is already shown

| Control | `uiSession` current | Panel open | Expected |
| --- | --- | --- | --- |
| click / Space | the manager | yes | `layout.selectPanel(null)`; no `openSession` |
| click / Space | another key or none | any | `openSession(managerId)` |

### BRAND-DT-06: keyboard repeat

| Key event | Expected |
| --- | --- |
| Space `repeat:false` | one `openSession` |
| Space `repeat:true` (held) | prevented and consumed; no second `openSession` |
| Enter `repeat:false` | one `openSession` |
| Space `repeat:false` after resetting the current key | one `openSession` |


## State transitions

| Row | From | Event | To |
| --- | --- | --- | --- |
| BRAND-ST-01 | connected (connection live) | the strip topic skipped, or a strip frame that is null / an array / a string / a number | connected, the last good strip kept (its theme) |
| BRAND-ST-10 | connected | the one connection errors with CONNECTING / CLOSED | offline (error light) |
| | offline | valid asks frame | connected |
| BRAND-ST-02 | connected | asks error with CLOSED (the one connection's) | offline (error light) |
| | offline | valid asks frame | connected |
| BRAND-ST-03 | connected | strip `on:false` | offline |
| | offline | strip `on:true` | connected |
| BRAND-ST-04 | connected | asks frame without a manager id | offline; a frame with the id → connected |
| BRAND-ST-05 | connected | asks frame with an empty-string manager id | offline (reported ambiguity) |
| BRAND-ST-06 | idle | sessions running true | working |
| | working | sessions running false | idle |
| BRAND-ST-07 | fishball | strip frame brandStyle deepseek | DSH's FishLogo (same streams) |
| | deepseek | strip frame brandStyle fishball | fish art |
| BRAND-ST-08 | mounted | shell overwrites the label with its New Session word | label Fishball (the scoped MutationObserver restores it) |
| BRAND-ST-09 | mounted | status changes | the shell button's title is the new status text; aria-keyshortcuts stays removed |
| BRAND-TEAR-01 | mounted | brand part unmounted | slots unregistered, streams closed, styles removed, previous label/description/title restored (title null removed), aria-keyshortcuts restored, observer disconnected |
| BRAND-TEAR-02 | mounted | page root mark removed | slots unregistered, streams closed, previous label/description/title restored, aria-keyshortcuts restored, observer disconnected |
| BRAND-NS-01 | before logo | shell rerenders / logo mounts / shell replaces controls | wide button hidden before ownership / visible when owned / hidden on replacement until owned again; actual New Session stays hidden |

## Ambiguities

1. The requirement says "no manager id" for Offline but does not say whether an empty string counts
   as "no manager id". The rows assert that it does (no valid manager); the implementation agrees.
2. The status text's exact wording is only exemplified ("Connected", "Working", "Offline",
   "Waiting for you (2)"); the rows use those words, with the count appended for attention. The
   `data-fishball-logo-state` words are not given; the rows use `idle`, `working`, `attention`,
   `offline` (the wording the requirement uses for the four states).
3. The motion rows read the computed animation in Chromium; they assert a running animation without
   a reduced-motion preference and none with `(prefers-reduced-motion: reduce)`, not a class name.
4. "The eye is magenta" is asserted as a magenta-family paint; the drawing uses a pink-magenta
   (`#EC0A6E`), not the pure `#ff00ff` word.
5. FishLogo observation (2026-11-20 change): the helpers' primitives stand-in draws a bare
   `<svg data-primitive="FishLogo">` and drops `size`. `../support/brand-shell.mjs` (`withFishLogo`) keeps that stand-in
   and marker, draws DSH's own FishLogo geometry over it (both SDKs' bundle: `width = size`,
   `height = size·17.04/23.16`, viewBox `0 0 23.16 17.04`, default size 24, one `currentColor` path; the
   path itself is a fixture), and records the passed `size` in `data-fbtest-fishlogo-size`, so BRAND-EP-01
   asserts `size` 24 was passed rather than relying on the default.
6. "Tag shadow" does not say text-shadow or box-shadow, nor which layer: BRAND-EP-10 reads the tag's
   box-shadow, or its text-shadow when there is no box-shadow, and asks that any layer be the accent (the
   drawn shadow is a background-coloured ring then the accent copy). The darkened pill blue has no given
   value: the row asks for an opaque fill whose blue channel leads, at 4.5:1 or more against the pill's text
   colour, which must be white.
7. The image-loop fix (2026-11-22; the user's confirmed design "everything over one connection"): the
   strip and asks views arrive on the page's ONE connection (`/api/fishball/page/events?lang&tz`, messages
   `{topic, frame}`), whose health is every view's. BRAND-ST-01's old step "a stale or closed strip stream
   alone leaves the brand connected" describes a state that no longer exists. On the lead's decision of
   2026-11-22 the row keeps its intent, "a problem confined to the strip does not make the brand look
   disconnected", at the level where a strip-only fault still exists, the strip topic: on a live
   connection a skipped strip topic (the Host's provider threw; no strip frame arrives) or a strip frame
   that is not a strip frame leaves the brand connected with its last good strip. BRAND-ST-10 is added:
   the brand follows the one connection's stale/closed health. BRAND-EP-05 now expects one source, the
   page connection, where it expected `/api/fishball/asks/events` and `/api/fishball/strip`.

## BRAND-AVATAR — Fishball's reply avatar on its page (GENTLE-TOOLS, requirement A, 2026-11-21; re-baselined 2026-12-21)

fishball-page styles each Fishball message row (`[data-chat-flow-kind="fishball-message"]` in `main.conversation`
under `<html data-fishball-page>`): its `::before` draws an avatar. Since the main-session appearance (the lead,
2026-12-21) the main conversation's avatar is main's 24px tile: `<html>` carries `--fishball-main-avatar-light` and
`--fishball-main-avatar-dark` (data: URLs of the tile, that scheme's surface and ink, with the 16px glyph, the fish
eye in the accent) and the avatar shows the light one, or the dark one under DSH's `body[data-ds-dark-theme]`. The
look is core's `configForms.get('fishball-core')` value (`appearance`, legacy `brandStyle`), followed by
`subscribe()`. `<html>` never carries `data-fishball-page-brand` (removed) nor `data-fishball-brand` (core's
settings hook), and the page never touches an element that does. DSH's `FISH_LOGO_PATH` is never drawn.
The name label `::after` ("Fishball") and the row box do not change; rows that are not Fishball replies in
`main.conversation` get nothing.

Level: fishball-page's real client in navPage (`../support/nav-page.mjs`), a ConfigForm stand-in and an <html>
inline style (avatar.mjs). The drawing is the page's own style rules computed in headless Chromium (motion.mjs
`evaluateHtml`), with <html>'s attributes and inline custom properties. Cases: `avatar-cases.mjs`.

| Id | Technique | Checks |
| --- | --- | --- |
| AVATAR-EP-01 ×6 | EP | nothing stored / legacy deepseek / legacy other case / {rocket, violet} / {chat, #0AF} / no value yet → `<html data-fishball-main-icon>`, both avatar properties set, `data-fishball-page-brand` never written |
| AVATAR-EP-04 ×2 | EP | a settings-section-like `[data-fishball-brand]` element in the same document, a live change and teardown: `<html>` never carries or is written `data-fishball-brand` / `data-fishball-page-brand`; the section is untouched |
| AVATAR-EP-02 ×5 (browser) | EP | per stored setting: the avatar is that colour's tile (surface and ink) in light and, under `body[data-ds-dark-theme]`, in dark; never FISH_LOGO_PATH |
| AVATAR-EP-03 unchanged (browser) | EP | ::after "Fishball", its box and the row box the same whatever is stored; other rows get no avatar and no label |
| AVATAR-EP-05 expanded reply plain (browser) | EP (MSG-USER) | an expanded `assistant-step` / `response` reply has no avatar, no label and the same content box as an unstyled reply; the message row has a bubble |
| AVATAR-ST-01 | ST | a form notification {} → {rocket, violet} → {} moves `data-fishball-main-icon` live, no slot re-registration |
| AVATAR-ST-02 (browser) | ST | the drawn avatar follows {} → {rocket, violet} → legacy deepseek live |
| AVATAR-ST-03 teardown | ST | unmounting removes `data-fishball-main-icon` and both avatar properties and the form subscription; a later change writes nothing |

## FOOTER-LOGO — the main row's icon (requirement of 2026-12-09; re-baselined 2026-12-21)

fishball-page's return-to-main control is the main row of the page's Project sessions list (`sidebar.footer.action`
entry `fishball-page.sessions`, owner prop `{wide}`; the button `[data-fishball-session-kind="main"]` carrying
`data-fishball-nav="fishball"`; the retired `fishball-page.return` entry is not registered). Since the main-session
appearance it shows main's tile with its glyph at two thirds, 20px in the wide row (2026-12-23) and 24px in the rail, carries
`data-fishball-nav-icon` = the shown icon key, never draws DSH's `FishLogo`, and the fish's eye is the accent; it
follows core's form live without remounting. Level: `../support/appearance-page.mjs`. Cases: `footer-logo-cases.mjs`.

| Id | Technique | Checks |
| --- | --- | --- |
| FOOTER-LOGO-EP-01 ×7 | EP | nothing stored / legacy deepseek / other case / unknown / non-string / {flask, leaf} / {fishball, #0891B2} → the shown icon, one glyph, the eye in the accent, no FishLogo |
| FOOTER-LOGO-BVA-01 ×2 | BVA | wide true / false → the glyph of the 20px / 24px tile |
| FOOTER-LOGO-BVA-02 | BVA, ST | re-rendering the slot wide true → false → true keeps the glyph and the icon |
| FOOTER-LOGO-ST-01 ×2 | ST | wide and rail: {} → legacy deepseek → {rocket, violet} → {} live through the form, no slot re-registration |
| FOOTER-LOGO-ST-02 | ST | legacy deepseek → unknown brandStyle live: the fish with the magenta eye |

## LOGO-FIX (fault and native-input rows)

| Id | Level | Checks |
| --- | --- | --- |
| LOGO-FIX deferred `<slot>` ×2 | DSH's real renderer `SlotRegistry` | a deferred slot declaration that fails releases both declaration waits, every entry and every Cordis declaration effect |
| LOGO-FIX initial / second / late / dispose / reentry | scripted page | a failing inject or disposer never strands an injection, an occupant or the page-root observer |
| LOGO-FIX pending / failed / ready / unmounted | Chromium (LITE env) | trusted pointer, Enter and Space on the native wide brand button run only the permitted session effect in every phase of the brand chunk |

BRAND-EP-08 (the rc.1 drawer row) is registered only on a DSH whose sidebar is a drawer below 768px
(0.2.2-rc.1, the release matrix).
