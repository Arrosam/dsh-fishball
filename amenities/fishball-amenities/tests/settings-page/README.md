# fishball-amenities: the members' settings pages

Black-box cases for R4 (the umbrella's client pages) and R5 (manifests), relayed by the lead on
2026-11-22, and the page's public hooks the implementer relayed the same day (dictionary keys `hint`,
`summary.<row>`, `field.<field>`, `save`, `unavailable`…; data attributes `data-amenities-setting`,
`data-amenities-list`; `role="alert"` errors). Later, the Settings editor placement (slot
`fishball.settings.editor`, an entry per row by `id`, labelled by `title.<row>`) joined them; its cases
(PG-EP-07, PG-ST-04) came with R3 phase 2 (2026-12-05). `client.js` was not read. Names:
`<case id> <row> [DSH <v>] <title>`, on the current DSH. Two business areas share one world:

| entry | cases | area |
|---|---|---|
| `../collection-discovery.test.mjs` | [discovery.mjs](<discovery.mjs>) | the hint, both placements of each row (Plugins Configure entry, Settings editor) while served, the summary, the client manifest |
| `../heartbeat-editing.test.mjs` | [editing.mjs](<editing.mjs>) | fields, labels, boundaries, save/unset, unavailable/read-only, drafts across placements |

## World ([page.mjs](<page.mjs>))

- client.js runs unread in `fishball-test-helpers/scripted-page`; its plugin is applied by the current DSH's
  real Cordis with the page's `slots` and `locale`, plus this area's scripted `configForms` and
  `settingsSchema` (rehydrate = `new Schema(json)` of the current DSH's schemastery, validate), built from
  DSH's dsh-client-ui-settings contracts; `whileServed` is DSH's own algorithm over the scripted mirror.
  An entry is found by its key (Plugins slots) or its id (the Settings editor slot).
- The primitives are DSH's own SettingsForm, SettingsValueField, settingsNumberField, settingsTextField and
  SettingsFormModel, read from the DSH under test's frontend source map ([primitives.mjs](<primitives.mjs>));
  Button and Input are pass-through fakes. A DSH without the map fails the fixture as unsupported (every
  version engines.dsh admits ships one); another version's frontend is never borrowed.
- The Host model: per namespace, the view DSH's own dsh-settings serves for the member's real Config
  (`fishball-test-helpers/settings` `servedNamespace`; fishball-heartbeat's published export);
  `mutate(ops, rev)` is refused on a stale revision, when not writable, when told to refuse, or when the
  result fails the Config; otherwise it stores the user layer, bumps the revision and re-serves.
  `reschema` serves a changed schema.

Configurable rows: `fishball-heartbeat`; never: `fishball-taskboard`, `fishball-amenities`.

## Cases

| Id | Technique | What it proves |
| --- | --- | --- |
| PG-EP-01 | EP | one module, the plugin's inject, only React and DSH's primitives required |
| PG-EP-02 | EP | the bundle hint stays, keyed by the package name, says to open a component |
| PG-DT-01 | DT | excluded rows served too: still exactly the configurable rows' Configure entries and editors |
| PG-ST-01 | ST | not served → served → withdrawn → served, both placements, no duplicate; plugin disposed → every entry gone |
| PG-EP-03 | EP | summary view: one non-empty line, no controls |
| PG-EP-07 | EP | the Settings editor: id = row, label = the row's title, the same fields as Configure |
| PG-MF-01 | EP | the umbrella's dsh.client.inject includes @deepseek-ai/dsh-client-ui-settings |
| PG-EP-04 | EP | page view: scalar fields in schema order, then list fields in schema order (the form's one Save follows its scalar fields, a list has its own Save) |
| PG-EP-05 | EP | labels from the dictionary (en, zh), hint = the schema description |
| PG-EP-06 | EP | a field with no label renders under its name |
| PG-BVA-01 | BVA | each number field at min / max accepted; min−1, max+1, a fraction and text block Save |
| PG-UC-02/03 | UC | two fields in one Save; emptied → unset (a timer field and a defaulted field: one per partition) |
| PG-ST-02/03 | ST | ready → unavailable shows the message instead of controls; writable false disables every control |
| PG-ST-04 | ST | per-placement drafts: a save in one keeps the other's draft over an equivalent re-served schema; a changed schema rebuilds it |

The generic list editor in client.js has no case: no configurable row serves a list. Whether to keep it
as a schema contract or retire it is an open owner decision.
