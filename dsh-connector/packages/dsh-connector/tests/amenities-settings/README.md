# Adapter card (dsh-connector-adapter)

The member's staged card from the settings redesign (the client metadata URL https), the same card on the
connector page's Advanced tab and on the member's Plugins Configure page (`plugins.row.config`, keyed
`dsh-agent-connector#<row>`). Run in [../support/settings-world.mjs](<../support/settings-world.mjs>).

| File | Ids | Technique | What it proves |
| --- | --- | --- | --- |
| [configure-pages.test.mjs](<configure-pages.test.mjs>) | CFG-DT-01, CFG-EP-01/02 | DT, EP | Configure entries per served row (without the connector row; a served row of the removed dsh-connector-watchdog gets none); summary view; the page's cards; read-only |
| [adapter-card.test.mjs](<adapter-card.test.mjs>) | AD-EP-01, AD-DT-01, AD-ST-01 | EP, DT, ST | the metadata URL (https; empty unsets); a new connector entry's rules; remove and Discard |
| [packaging.test.mjs](<packaging.test.mjs>) | PG-MF-* | EP | unchanged: dependencies, bundles and patch rows |

Retired with the redesign (the old generic form editors): placement.test.mjs, scalar-settings.test.mjs,
adapter-servers.test.mjs, watchdog-model.test.mjs, page.mjs, primitives.mjs, steps.mjs, USE-CASES.md. Removed with dsh-connector-watchdog (owner decision, PS1-ADVISOR):
watchdog-card.test.mjs.
