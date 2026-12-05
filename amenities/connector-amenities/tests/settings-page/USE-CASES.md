# dsh-connector-amenities: the members' settings pages

Black-box cases for R4 (the umbrella's client pages) and R5 (manifests and patch), relayed by the lead
on 2026-11-22 with the lead's addition on the adapter list rules, and the page's public hooks the
implementer relayed the same day (dictionary keys `hint`, `summary.<row>`, `field.<field>`,
`field.<list>.<item>`, `save`, `add`, `remove`, `discard`, `unavailable`…; data attributes
`data-amenities-setting`, `data-amenities-list`, `data-amenities-list-item`, `data-amenities-model`;
`role="alert"` errors). Names: `<case id> <row> [SDK x] <title>`; the page cases run once per DSH of
the run, the packaging cases once.

## World ([page.mjs](<page.mjs>), steps in [steps.mjs](<steps.mjs>))

- client.js runs as a classic script in a node:vm page (`dsh-connector-test-helpers/page/browser-sandbox`); its
  plugin is applied by the SDK's real cordis Context with `slots` and `locale` (`dsh-connector-test-helpers/page/services`),
  a scripted `configForms` and `settingsSchema` (rehydrate = `new Schema(json)` of the SDK's schemastery,
  validate) built from DSH's dsh-client-ui-settings contracts; `whileServed` is DSH's own algorithm over the
  scripted mirror.
- React is the hook shim (`dsh-connector-test-helpers/page/react-shim`). The primitives are DSH's own
  SettingsForm, SettingsValueField, settingsNumberField, settingsTextField and SettingsFormModel, read from
  the installed 0.2.2-rc.3 web frontend's source map ([primitives.mjs](<primitives.mjs>)); Button and Input
  are pass-through fakes.
- The Host model: per namespace, the view DSH's own dsh-settings serves for the member's real Config over
  an optional composition layer (`inherited`); `mutate(ops, rev)` is refused on a stale revision, when not
  writable, when told to refuse, or when the result fails the Config; otherwise it stores the user layer,
  bumps the revision and re-serves.

Configurable rows: `dsh-connector-adapter`, `dsh-connector-watchdog`; never: `preset-watchdog`,
`dsh-connector-amenities`. Each served row has a Plugins row entry (`plugins.row.config`, key
`<umbrella>#<row>`) and a Fishball settings-card editor (`fishball.settings.editor`, id `<row>`).

## Cases by area

| Area (file) | Id | Technique | What it proves |
| --- | --- | --- | --- |
| placement | PG-EP-01 | EP | one module, the plugin's inject, only React and DSH's primitives required |
| placement | PG-EP-02 | EP | the bundle hint, keyed by the package name, says to open a component (en, zh) |
| placement | PG-DT-01/ST-01 | DT/ST | none / excluded / each / both rows served, withdrawn, served again → row and card entries; disposal withdraws all |
| placement | PG-EP-03 | EP | summary view of each row: one non-empty line, no controls |
| placement | PG-EP-04/05 | EP | per row, en and zh: one control per served field (models, scalars, lists, each in schema order), dictionary labels, description hints |
| placement | PG-ST-02/03 | ST | per row: writable false disables every control, true enables them; then unavailable replaces them with the message |
| placement | PG-EP-04/06 | EP | per row: an unlabelled scalar appended to the schema renders under its name, after the scalars, before any list |
| placement | PG-EP-07 | EP/ST | the card is labelled by its heading, its list inputs carry visible labels and no hints; the row page hints (description captions, placeholder, title); the two keep independent drafts |
| scalar-settings | PG-BVA-01 | BVA | min−1, max+1, a fraction and text each block Save; nothing written |
| scalar-settings | PG-UC-02 | UC | closing discards; min and max saved as Numbers in one mutate at the read revision; reset unsets |
| scalar-settings | PG-UC-03, PG-UC-03/04 | UC | a stored number emptied is an unset; a stored text value is shown, a typed one set as a string, emptied it is an unset |
| adapter-servers | PG-LS-EP-01/UC-01, PG-LS-UC-02 | UC | stored items shown, no Save before an edit; Add + fill + Save writes the whole list at the read revision; edit; Remove down to [] |
| adapter-servers | PG-LS-DT-01 | DT/BVA | refused: empty / bad / 33-character name, missing url, duplicate name, http off loopback, ftp, non-URL (rule fields aria-invalid); accepted: 32-character name, http on 127.0.0.1, [::1], localhost |
| adapter-servers | PG-LS-ST-01 | ST | a refused save keeps the draft and the retry lands; a stale revision is refused, the draft kept |
| watchdog-model | PG-MD-EP-01 | EP | defaults to disabled; plain and per-effort catalog models in en and zh |
| watchdog-model | PG-MD-UC-01 | UC | a plain or effort model is written at once; the empty option unsets |
| watchdog-model | PG-MD-DT-01 | DT | over an inherited model the empty option names it exactly in en and zh (not "Disabled"), also after and clearing re-inherits it; a saved model missing from the catalog keeps a fallback label and can be cleared |
| watchdog-model | PG-MD-ST-01 | ST | missing / failed / empty catalog shows a note, other settings stay; a refused pick shows an alert |
| packaging | PG-MF-01/02 | EP | the umbrella's dsh.client.inject has @deepseek-ai/dsh-client-ui-settings; members and umbrella depend on and bundle dsh-connector-shared |
| packaging | PG-MF-03 | EP | the umbrella's patch = its own row, then the adapter's and Watchdog's own patch rows unchanged and in order |

Ids joined with `/` are cases merged from the earlier single suite (one page now proves both). The
earlier PG-EP-06 loop over `labelledExtra` generated no case and was removed.
