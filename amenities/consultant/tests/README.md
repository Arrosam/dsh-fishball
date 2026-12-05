# fishball-consultant tests

Run from the repository root with `npm test -w fishball-consultant`. Black-box: written from the
requirements, not from `src/`. One file per business area; `describe` groups split an area.

| File | Covers |
| --- | --- |
| `request-advice.test.mjs` | eligibility in order (input → model route → host), UTF-8 byte boundaries per field, route trimming and malformed routes, the prompt and label, result mapping (advice, EMPTY_ADVICE, CONSULTATION_FAILED with stopReason/advice/diagnostic/reason) |
| `child-lifecycle.test.mjs` | the spawn spec, start rejection (and cancellation during start), release before answering, exactly one dispose per outcome, dispose failures logged, cancellation while waiting or starting, concurrent asks |
| `model-settings.test.mjs` | `Config` parsing (real schemastery) and `readModel`; the settings page: saved route read as the consultant reads it, loading/unavailable/unknown-catalog states, the writes each pick sends, refused/failed saves, read-only |
| `installation.test.mjs` | manifest exports/peer, the rows the package's patch inserts, the entry's fishballInstance (apiVersion 2) binding and missing-core warning, `consultant_ask` schema/execute/render and its prompt section, the advisor preset plugin, the client's two Configure keys and one Settings editor |

Support: `support/consultation.mjs` (a consultant over fresh fakes and the shared vocabulary),
`support/fakes.mjs` (subagents service whose steps are promises, exec, agent context, logger),
`support/settings-page.mjs` (client.js run unread in node:vm on fishball-test-helpers' React shim
with a fake config form, catalog and locale) and `support/sdk.mjs` (maps `@deepseek-ai/schemastery` to
the installed DSH's through fishball-test-helpers' SDK-optional discovery; without an installed DSH an
inert double is used and the parsing and patch cases skip). fishball-core's copy of the rows (core
bundles this package) is checked by fishball-core's own tests, because this package may not read another workspace.
