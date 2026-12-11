# R-FIX-FUI F3 (stream health) and F9 (ask time locale), re-baselined for the question deck

Requirement: the R-FIX-FUI brief F3 and F9 (lead, 2026-11-18), with the review additions (Reconnect
reopens every fishball-ui stream; a stream closed and then re-subscribed reads stale), re-baselined for the
question deck (owner-approved design v9: a stale stream locks the options and Skip
and shows the stream notice; the card's answer field is gone since the native composer requirements' R1, 2026-12-11) and approach D (the owner, 2026-12-11): the closed pile and the open window are
one `conversation.input.dock` entry, which holds the asks stream; it is released when the dock unmounts or
the asks plugin is disposed.

Two pages. The connection's lifecycle rows that need only the closed pile use the scripted DSH page
(`page.mjs` over `../support/ui-page.mjs`). Every row about the open window uses the live Chromium deck page
(`../support/deck-live.mjs`), which draws the open window, the session input face and real input. Entry file: `../stream.test.mjs`; run
`node scripts/test.mjs fishball-ui --file=stream`.

| Id | Technique | Expected outcome |
| --- | --- | --- |
| HEALTH-ST-00 | ST | No frame, no error → no notice |
| HEALTH-DT-01 asks `<stale\|closed> <en\|zh>` (4) | DT (health × lang) | The window shows the notice in the language and `[data-fishball-asks-stale]`; the cached front card stays readable; options and Skip are locked; Reconnect only when closed |
| HEALTH-ST-04 | ST | Stale → a valid frame unlocks them and the notice goes |
| HEALTH-EP-01 | EP | Not JSON / null / no cards array / an array do not count as fresh: still stale and locked |
| HEALTH-ST-05 | ST | Closed → Reconnect → one open stream, stale → frame → live |
| HEALTH-ST-07 | ST | Closed, every asks view unmounted, remounted → stale (not closed) |
| HEALTH-ST-08 | ST | Unmounting every asks view (the closed pile) closes every EventSource |
| HEALTH-ST-09 | ST | Open → one stream; the dock unmounted with the window open → the window goes too, no stream; the dock again → one; disposing the asks plugin → none |
| TIME-DT-01 en / zh | DT (UI language × runtime default) | The front card's time is `new Date(askedAt).toLocaleString('en' \| 'zh-CN')`, never the page's forced default |

**Retired:** the strip card rows (MULTI-3 requirement D: HEALTH-DT-01 strip, HEALTH-ST-01 / 02 / 03); the old
pile's row controls (Confirm, Skip, answer box per row) are replaced by the deck's controls above.
