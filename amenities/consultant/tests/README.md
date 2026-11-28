# fishball-consultant tests

Run from the repository root with `npm test -w fishball-consultant`. Black-box: written from the
requirements, not from `src/`.

| File | Covers |
| --- | --- |
| `constants.test.mjs` | ids, host contract, subagent spec, tool, byte limits, codes, `refuse()`, the CONFIGURE_MODEL and EMPTY_ADVICE messages |
| `inputs.test.mjs` | `askInput` partitions and UTF-8 byte boundaries, `modelOf`, `promptOf` order |
| `ask.test.mjs` | `ask` decision order, the startActivation spec, advice and failure mapping (an empty completed answer is EMPTY_ADVICE), one dispose per outcome, cancellation, independent calls |
| `host.test.mjs` | `mountTools`: the one `consultant_ask` tool, schema, render, execute never throwing, the prompt section (names CONFIGURE_MODEL and EMPTY_ADVICE) |
| `config.test.mjs` | `Config` parsing (unset, saved, legacy values), the volatile field, `readModel` |
| `advisor.test.mjs` | the advisor preset plugin (`tools.restrict({ allow: [] })`) and the `./advisor` export |
| `index.test.mjs` | the entry: name, no retired injects, the fishballInstance (apiVersion 2) setup that mounts the tool |
| `package.test.mjs` | manifest exports/files/peers, the retired CONTRACT.md, the rows the package's patch inserts |

`support/sdk.mjs` maps `@deepseek-ai/schemastery` to the installed DSH's real schemastery (launcher
version or `FBTEST_DSH_RUNTIME`). Without an installed DSH it uses an inert double and skips the cases
that parse or load patches. `support/fakes.mjs` holds the subagents, exec, agent-context and logger
fakes. The collection's copy of the rows is checked by fishball-amenities' own tests, because this
package may not read another workspace.
