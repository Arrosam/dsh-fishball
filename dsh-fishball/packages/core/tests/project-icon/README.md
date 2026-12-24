# fishball-core tests: project-icon (main's self-drawn icon)

Entry files: [project-icon.test.mjs](<../project-icon.test.mjs>) and, for the look a connected DSH shows,
[project-icon-look.test.mjs](<../project-icon-look.test.mjs>), each registered once on the current DSH. Requirements: the
implementation contract [project-icon.md](<../../../../../amenities/taskboard/docs/project-icon.md>) ("Main identity to core
and the connector") and core's contracts (`index.d.ts` `FishballInstance.mainIcon`, `MainIcon`; README "Main identity").

| file | requirement | ids | cases |
|---|---|---|---|
| [main-icon.mjs](<main-icon.mjs>) | `mainIcon.set`: null / valid / drawnIcon null or absent with a valid revision → versioned clear, without one → none, invalid revision ignored / malformed ignored; the status snapshot's `mainIcon`; listeners only on change | MAIN-ICON-EP-01..07, BVA-01, ST-01 | 50 |
| [offer.mjs](<offer.mjs>) | `embed-ui.identity.set({icon})` on connect, tools list and change; never when not listed; once per accepted value per connection; again after reconnect or refusal; withheld from the model and the bridge; the versioned clear offer; set_access_url regression | MAIN-ICON-OFFER-ST-01/02/03, EP-01/02, DT-01 | 6 |
| [board-word.mjs](<board-word.mjs>) | `mainIconBoard` beside `mainIcon`, on the owner's page stream (`strip` frames), in the snapshot and in the status emissions: awaited from core's start and from a board's detach, spoken at the board's word (drawing, clear, null; also a late one), absent after 5000 ms | MAIN-BOARD-ST-01, BVA-01 | 16 |
| [look.mjs](<look.mjs>) | `identity.set({icon, appearance: {icon, color}})` to a target whose schema lists `appearance`: the resolved look (saved appearance × brandStyle × main's drawing), preset keys and custom hexes; saves through the running DSH's settings, a config file edit, the drawing's life; calls in flight, refused and failed calls, reconnect, offline edits, restart, the hosted parent; old and new connectors, tool lists that change | MAIN-LOOK-DT-01/02/03, EP-01/02/03, BVA-01, ST-01..10 | 43 |
| [look-wait.mjs](<look-wait.mjs>) | after a start of core, a look that may need the drawing is held back until the board's first word or 5000 ms after `fishballInstance` is provided; a board that detaches starts the same wait (attached again, another drawing, a clear, no board); presets, saves to a preset, older connectors and set_access_url never wait; core stopped during the wait | MAIN-LOOK-WAIT-DT-01/02, EP-01, BVA-01, ST-01..03 | 29 |

[world.mjs](<world.mjs>): a booted standalone Fishball DSH (../support/core-world.mjs `bootCore`) with this area's extension
[ext.mjs](<ext.mjs>) (core's own world ops plus `mainIcon.set` and a status emission recorder), and fake target DSHs that list
embed-UI's identity tool (or not), can refuse it, and can announce `tools/list_changed`. A reconnect is the fake dropping its
issued tokens and streams (`dropAccess`). The wait for a board is 5 s of real time, so a case that has to look within it runs in
`withinWait`: only a start of core that outlasted the wait is made again (`HARNESS.starts` at most), any other failure stands.
A board is `mainIcon.set` from the case, or on a restart the stand-in row
[fixtures/board-row.mjs](<fixtures/board-row.mjs>), which speaks as it attaches (or `boardAfterMs` later) and says null as it detaches. [wire.mjs](<wire.mjs>) holds the identity tool as an older and a newer connector list
it; a fake refuses any call outside the schema it lists, and every step checks that none was refused for that. [constants.mjs](<constants.mjs>) restates the contract's values.

Values JSON cannot carry across the process boundary (NaN, Infinity, undefined) are sent as marker strings and revived in
the DSH process (ext.mjs).
