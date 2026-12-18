# fishball-core tests: ui-cua guard (RC4-CUA)

Core's bundle patch switches DSH's computer use off in the Fishball profile ([DESIGN.md](<../../../../DESIGN.md>)
§25 row "Computer use (2026-12-19, DSH 0.3.0-rc.4)"; rc.4's dsh-cua defaults `enabled` to true): a non-insert
patch on DSH's existing `ui-cua` row whose config is exactly `{ enabled: false }` and nothing else, so
the row keeps its plugin name and platform `disabled` test; the owner's later profile patch still wins;
a DSH without the Web CUA rows only warns. Entry [../ui-cua-guard.test.mjs](<../ui-cua-guard.test.mjs>);
rows in [cases.mjs](<cases.mjs>), values in [constants.mjs](<constants.mjs>).

**How it is observed.** Core's `cordis.patch.yml` and a scratch owner profile patch (written with
cordis-plugin-include's `stringifyEntryYaml`) are parsed by the current DSH's dsh-app-boot
`loadOverlayPatches` and composed over dsh-base's and dsh-web-app's shipped bundle patches by its
`composeEntries` (cordis-plugin-include's `applyEntryPatches`), through the shared `DshPatchHelper` whose
`bundlePatchFiles` and `skippedPatch` hooks leave out `cua.patch.yml` and collect the skip warnings. The
composed config is validated by the installed `@deepseek-ai/dsh-cua`'s exported `Config`. A DSH without
the Web CUA rows is the same composition without dsh-web-app's `cua.patch.yml`. No core code is loaded.

| id | technique | input | expected |
|---|---|---|---|
| RC4-CUA-R1-EP-01 | EP (the guard entry) | core's patch alone | one non-insert `ui-cua` entry, keys exactly `id` and `config`, config exactly `{enabled:false}`; core inserts no `ui-cua` row |
| RC4-CUA-R2-EP-01, R2-EP-02, R3-DT-01 | DT rule 1 (no owner layer) | shipped bundles + core | one `ui-cua` row, config `{enabled:false}` carried explicitly (not the schema default); name, `disabled` and every other field as shipped; dsh-cua's `Config` yields `enabled` false |
| RC4-CUA-R3-DT-02 | DT rule 2 | + owner `{enabled:true}` after core | config `{enabled:true}`, `Config` true; name and `disabled` unchanged |
| RC4-CUA-R3-DT-03 | DT rule 3, EP (owner agrees) | + owner `{enabled:false}` after core | config `{enabled:false}` |
| RC4-CUA-R3-DT-04 | DT rule 4 (layer order) | owner `{enabled:true}` before core | core's later patch wins: `{enabled:false}` |
| RC4-CUA-R4-EP-01 | EP (DSH without the Web CUA rows) | shipped bundles minus `cua.patch.yml` + core | no throw, no `ui-cua` row, exactly one new warning (`ui-cua` not found); every other composed row as with the CUA rows |
| RC4-CUA-R4-BVA-01 | BVA (empty entry list) | core over nothing | no throw, no `ui-cua` row, one `ui-cua` not-found warning; core's own inserted rows composed |

Not covered here: the rc.4 default (`enabled` true) itself; only DSH 0.3.0-rc.2 (default false) is
installed, so R2's independence from the default is asserted on the raw composed config.
