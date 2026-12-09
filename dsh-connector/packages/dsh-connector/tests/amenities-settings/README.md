# Watchdog and Adapter cards (dsh-connector-watchdog, dsh-connector-adapter)

The members' staged cards from the settings redesign (copy.js tips: patrol 60–86400 s, judgement 30–900 s,
messages 1–100, bytes 1024–1048576; the client metadata URL https), the same cards on the connector page's
Watchdog tab and Advanced tab and on each member's Plugins Configure page (`plugins.row.config`, keyed
`dsh-agent-connector#<row>`). Run in [../support/settings-world.mjs](<../support/settings-world.mjs>).

| File | Ids | Technique | What it proves |
| --- | --- | --- | --- |
| [configure-pages.test.mjs](<configure-pages.test.mjs>) | CFG-DT-01, CFG-EP-01/02 | DT, EP | Configure entries per served member (without the connector row); summary view; the page's cards; read-only |
| [watchdog-card.test.mjs](<watchdog-card.test.mjs>) | WD-BVA-01, WD-ST-01, WD-ST-02, WD-DT-01, WD-EP-01 | BVA, ST, DT, EP | each limit's bounds; the judge model and its effort; "Supervise new sessions": stored unset/true → on, false → off, one Save writes one `superviseAllStarts` op (never `defaultScope`); off → on and back; the card's one switch and no Default scope row (en, zh, tips) |
| [adapter-card.test.mjs](<adapter-card.test.mjs>) | AD-EP-01, AD-DT-01, AD-ST-01 | EP, DT, ST | the metadata URL (https; empty unsets); a new connector entry's rules; remove and Discard |
| [packaging.test.mjs](<packaging.test.mjs>) | PG-MF-* | EP | unchanged: dependencies, bundles and patch rows |

Retired with the redesign (the old generic form editors): placement.test.mjs, scalar-settings.test.mjs,
adapter-servers.test.mjs, watchdog-model.test.mjs, page.mjs, primitives.mjs, steps.mjs, USE-CASES.md.
