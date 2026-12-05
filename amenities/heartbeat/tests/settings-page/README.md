# fishball-heartbeat: its settings page (PG-*)

The browser half fishball-heartbeat owns since the owner's decision of 2026-12-05 (the former fishball-amenities
client, moved here with its behaviour unchanged). Black-box cases for R4 (the page) and R5 (the manifest), relayed
by the lead on 2026-11-22 with the page's public hooks (dictionary keys `title.<row>`, `field.<field>`, `save`,
`unavailable`; data attributes `data-amenities-setting`, `data-amenities-list`), plus the 2026-12-05 placement:
ModuleLoader id and locale namespace `fishball-heartbeat`; `plugins.row.config` under
`fishball-heartbeat#fishball-heartbeat` (installed alone) and `fishball-core#fishball-heartbeat` (through
fishball-core) while the namespace is served; one `fishball.settings.editor` entry, id `fishball-heartbeat`,
order 20; no `plugins.bundle.config` hint. `client.js` was not read. Names: `<case id> <row> [DSH <v>] <title>`.

| entry | cases | area |
|---|---|---|
| `../settings-discovery.test.mjs` | [discovery.mjs](<discovery.mjs>) | both Configure keys and the Settings editor while served, no hint, the summary, the client manifest |
| `../settings-editing.test.mjs` | [editing.mjs](<editing.mjs>) | fields, labels, boundaries, save/unset, unavailable/read-only, drafts across placements |

## World ([page.mjs](<page.mjs>))

- client.js runs unread in `fishball-test-helpers/scripted-page`; its plugin is applied by the current DSH's real
  Cordis with the page's `slots` and `locale`, plus this area's scripted `configForms` and `settingsSchema`
  (rehydrate = `new Schema(json)` of the current DSH's schemastery, validate); `whileServed` is DSH's own
  algorithm over the scripted mirror. An entry is found by its key (Plugins slots) or its id (the editor slot).
- The primitives are DSH's own SettingsForm, SettingsValueField, settingsNumberField, settingsTextField and
  SettingsFormModel, read from the DSH under test's frontend source map ([primitives.mjs](<primitives.mjs>));
  Button and Input are pass-through fakes. A DSH without the map fails the fixture as unsupported.
- The Host model: per namespace, the view DSH's own dsh-settings serves for this package's real Config (index.js,
  `importBound`); `mutate(ops, rev)` is refused on a stale revision, when not writable, when told to refuse, or when
  the result fails the Config; otherwise it stores the user layer, bumps the revision and re-serves.

Configurable row: `fishball-heartbeat`; never: `fishball-core`, `fishball-taskboard`, `fishball-consultant`.

## Cases

| Id | Technique | What it proves |
| --- | --- | --- |
| PG-EP-01 | EP | one module, the plugin's inject, only React and DSH's primitives required |
| PG-EP-02 | EP | no bundle hint at all, with or without other namespaces served |
| PG-DT-01 | DT | other namespaces served too: still exactly the row's two Configure entries and one editor |
| PG-ST-01 | ST | not served → served → withdrawn → served (both keys, the editor, no duplicate); plugin disposed → every entry gone |
| PG-EP-03 | EP | summary view under each key: one non-empty line, no controls |
| PG-EP-07 | EP | the Settings editor: one entry, id = row, order 20, label = the row's title, the same fields as Configure |
| PG-EP-08 | EP | each Configure key (alone, through core): the row's fields, a Save writes the row's own namespace |
| PG-MF-01 | EP | dsh.client web with the three injects, exports ./client → ./client.js, files include client.js |
| PG-EP-04 | EP | page view: scalar fields in schema order, then list fields in schema order |
| PG-EP-05 | EP | labels from the dictionary (en, zh), hint = the schema description |
| PG-EP-06 | EP | a field with no label renders under its name |
| PG-BVA-01 | BVA | each number field at min / max accepted; min−1, max+1, a fraction and text block Save |
| PG-UC-02/03 | UC | two fields in one Save; emptied → unset (a timer field and a defaulted field) |
| PG-ST-02/03 | ST | ready → unavailable shows the message instead of controls; writable false disables every control |
| PG-ST-04 | ST | per-placement drafts: a save in one keeps the other's draft over an equivalent re-served schema; a changed schema rebuilds it |

Package icons and the packaging rows of this package (it is one of fishball-core's members) are fishball-core's
tests (`tests/icons`, `tests/members`).
