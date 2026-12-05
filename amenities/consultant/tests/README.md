# fishball-consultant tests

Run from the repository root with `npm test -w fishball-consultant`. Black-box: written from the
requirements, not from `src/`. One file per business area; `describe` groups split an area.

| File | Covers |
| --- | --- |
| `request-advice.test.mjs` | eligibility in order (input → model route → host), UTF-8 byte boundaries per field, route trimming and malformed routes, the prompt and label, result mapping (advice, EMPTY_ADVICE, CONSULTATION_FAILED with stopReason/advice/diagnostic/reason) |
| `child-lifecycle.test.mjs` | the spawn spec, start rejection (and cancellation during start), release before answering, exactly one dispose per outcome, dispose failures logged, cancellation while waiting or starting, concurrent asks |
| `model-settings.test.mjs` | `Config` parsing (real schemastery) and `readModel` |
| `card-placement.test.mjs` | the settings card (redesign): both add-on slots (order 20, always), the kit chunk, no Settings editor, the Configure page under both bundles = the add-on card, row off → title, purpose, switch, the head switch and requestRestart (shared cases of fishball-test-helpers/addon-card: CO-CARD-EP-01/02, ST-01, DT-01) |
| `card-model.test.mjs` | the card's model select: stored → shown (EP-01), each choice saved at once with ✓ Saved (DT-01: model with/without efforts, — unsets), effort control follows the model (ST-01), refused/failed save → failure line (DT-02) |
| `installation.test.mjs` | manifest exports/peer, the rows the package's patch inserts, the entry's fishballInstance (apiVersion 2) binding and missing-core warning, `consultant_ask` schema/execute/render and its prompt section, the advisor preset plugin |

Support: `support/consultation.mjs` (a consultant over fresh fakes and the shared vocabulary),
`support/fakes.mjs` (subagents service whose steps are promises, exec, agent context, logger),
`support/card.mjs` (the card's vocabulary, a test catalog and `openCard`: client.js run unread in
fishball-test-helpers/addon-card's scripted DSH page) and `support/sdk.mjs` (maps `@deepseek-ai/schemastery` to
the installed DSH's through fishball-test-helpers' SDK-optional discovery; without an installed DSH an
inert double is used and the parsing and patch cases skip). fishball-core's copy of the rows (core
bundles this package) is checked by fishball-core's own tests, because this package may not read another workspace.
