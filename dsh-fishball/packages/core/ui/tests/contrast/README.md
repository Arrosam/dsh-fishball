# fishball-ui: contrast (UI-FIX-F, RESHOOT fix 1, question deck R12)

Entry: [`../contrast.test.mjs`](<../contrast.test.mjs>). Ported from `test/v3/fishball-ui/contrast/`.

Authority: the user's UI-FIX-F requirements (2026-11-18: a placeholder at least 4.5:1 against its own fill,
light and dark; DSH design tokens only, no hard-coded colours) and the question deck's R12 (owner-approved
design v9, 2026-12-10): the closed pile's count meets WCAG AA 4.5:1 in light and dark on DSH tokens (the deck's
composer-copy placeholder went with the card's answer field: R1 of the native composer requirements, 2026-12-11).

## How (live browser)

The deck rows run in the live deck page ([`../support/deck-live.mjs`](<../support/deck-live.mjs>)): fishball-ui's
real entry and asks chunks, DSH's page styles and theme sheets (light is `body`, dark `body[data-ds-dark-theme]`),
one own question card on the page connection. fishball-test-helpers' colour probe (`PROBE`) runs in that page;
Fishball's own sheets are those mounted after DSH's. The sidebar target list still draws in the scripted page and
is written into a DSH document ([`page.mjs`](<page.mjs>)). The ratio is WCAG 2.x (fishball-test-helpers/wcag),
each translucent layer composited over what is behind it. Rows skip where no Chromium exists.

## Rows

| Id | Technique | Expected outcome |
| --- | --- | --- |
| DECK-CONTRAST-DT-02 `pile count <light\|dark>` (2) | DT | The closed pile's count text reaches 4.5:1 on its painted backdrop |
| UIFF-TOKENS-EP-01 `<front card option\|pile count\|target list> <theme>` (6) | EP | Every colour declaration of Fishball's sheets on the measured elements uses DSH tokens only |

## Retired with the old pile (design v9 replaces it)

Native composer (R1, 2026-12-11): DECK-CONTRAST-DT-01 (the composer copy's placeholder), the placeholder control
UIFF-ORACLE-CTRL-01 and UIFF-TOKENS-EP-01 `composer copy` (now `front card option`): the card has no answer field.
UIFF-ASK-DT-01 (the per-row answer box), RESHOOT-ASKBADGE-DT-01 (the shared badge), UIFF-TOKENS-EP-01 `ask card` /
`shared badge`, ASK-AMBER-DT-01 / ASK-AMBER-TOKENS-EP-01 / ASK-AMBER-EP-01 (the amber frame and beacon) and the
warning-Tag control of UIFF-ORACLE-CTRL-01. Earlier: UIFF-STRIP-DT-01 (MULTI-3 D03), RESHOOT-ASKBADGE-ST-01
(f24f814a), UIFF-ORACLE-BVA-01 (a duplicate of fishball-test-helpers' HLP-WCAG-*).

## Regression evidence (historical)

The UI-FIX-F / RESHOOT fixes predate 117cb2a2, so `--against` cannot reach them; the base-commit measurements
were 1.26:1 (placeholder, before UI-FIX-F) and 1.83:1 (badge light, before RESHOOT fix 1).
