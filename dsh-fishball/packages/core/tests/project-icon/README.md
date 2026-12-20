# fishball-core tests: project-icon (main's self-drawn icon)

Entry file: [project-icon.test.mjs](<../project-icon.test.mjs>), registered once on the current DSH. Requirements: the
implementation contract [project-icon.md](<../../../../../amenities/taskboard/docs/project-icon.md>) ("Main identity to core
and the connector") and core's contracts (`index.d.ts` `FishballInstance.mainIcon`, `MainIcon`; README "Main identity").

| file | requirement | ids | cases |
|---|---|---|---|
| [main-icon.mjs](<main-icon.mjs>) | `mainIcon.set`: null / valid / drawnIcon null or absent with a valid revision → versioned clear, without one → none, invalid revision ignored / malformed ignored; the status snapshot's `mainIcon`; listeners only on change | MAIN-ICON-EP-01..07, BVA-01, ST-01 | 50 |
| [offer.mjs](<offer.mjs>) | `embed-ui.identity.set({icon})` on connect, tools list and change; never when not listed; once per accepted value per connection; again after reconnect or refusal; withheld from the model and the bridge; the versioned clear offer; set_access_url regression | MAIN-ICON-OFFER-ST-01/02/03, EP-01/02, DT-01 | 6 |

[world.mjs](<world.mjs>): a booted standalone Fishball DSH (../support/core-world.mjs `bootCore`) with this area's extension
[ext.mjs](<ext.mjs>) (core's own world ops plus `mainIcon.set` and a status emission recorder), and fake target DSHs that list
embed-UI's identity tool (or not), can refuse it, and can announce `tools/list_changed`. A reconnect is the fake dropping its
issued tokens and streams (`dropAccess`). [constants.mjs](<constants.mjs>) restates the contract's values.

Values JSON cannot carry across the process boundary (NaN, Infinity, undefined) are sent as marker strings and revived in
the DSH process (ext.mjs).
