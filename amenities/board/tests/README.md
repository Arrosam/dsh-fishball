# fishball-board's tests

The package's own tests (docs/testing/README.md). fishball-board is shelved from 1.0.0-alpha.1
(SHELVE-BOARD, 2026-11-18) but still in this repository and still shipped inside the umbrella; these
rows keep its row-level behaviour pinned. Run them with

```bash
node scripts/test.mjs fishball-board
```

| entry | area | what it covers |
|---|---|---|
| `peers.test.mjs` | [peers/](<peers/cases.mjs>) | FEAT-PEERS: the board without core or with an older instance (`fishball-core-missing`, boot ok, does nothing), with a compatible fake core (apiVersion 2: its manager setup and manager-scope tools), the 30-day visibility window and the append-only archive |

## peers

Ported from `test/v3/fishball-board/peers` (2026-11-22, the test restructure). Written from the
requirements R-FB-06 and R-BRD-01/02, the cases PLAT-EP-04 row 1, PLAT-UC-06 and PLAT-BVA-01, and the
contracts (K3 `fishballInstance` apiVersion 2 since MULTI-0 (2026-11-28; X1/X2 unchanged, any other
apiVersion counts as no core), X1/X2 and §12.6/§12.7 of
[instance-extension-points.md](<../../../dsh-fishball/docs/history/plugins/instance-extension-points.md>)). The values and
their sources are in [peers/constants.mjs](<peers/constants.mjs>). The one K1 word it names
(`unsupported-operation`, the fake attention member's refusal) is restated there with its source, so
these tests need no connector contract.

**Techniques.** Use Cases (PLAT-UC-06 main and A1), Equivalence Partitioning (PLAT-EP-04 row 1, no
core; PEERS-EP-01 row 1, a compatible fake core, apiVersion 2; PEERS-EP-02 row 1, an instance without
apiVersion), Boundary Value Analysis (PLAT-BVA-01 rows 1–3: 29 d 23:59:59, 30 d, 30 d + 1 s since done;
archived at exactly 30 d, Q-24; PEERS-BVA-01 rows 1–2: apiVersion 1 and 3, the neighbours of the one
valid value 2, whose on-point is PEERS-EP-01 row 1), Decision Table (the version seam: instance present
and apiVersion === 2 → the manager setup; otherwise → no core). No ST rows (no states to walk). 10 cases.

**How it is observed.** In-process ([peers/world.mjs](<peers/world.mjs>)): the board's real row
(`index.js`, `fishball-test-helpers/bind` `rowModule`) mounted as a loader row of the current DSH
(real cordis, cordis-plugin-loader and dsh-session through `importDsh`), with DSH's `tools` and
`profileContext` as recording fakes and, for the core partitions, a fake `fishballInstance`
(X1/X2/X8/X9; apiVersion 2 by default, or an older instance's version fields). The clock is node:test's MockTimers on `Date` only. Oracles: "boot ok" is
the row's fiber ACTIVE; "does nothing" is no tool in the global registry or the manager scope, no manager setup and no file
under the home; "its manager setup" is one setup under `fishball-board` putting board_write,
board_read, board_search and the `fishball-board-search` section in the manager scope only;
"visible" is `board_search`'s `onBoard`; "no record deleted" is the archive file only growing.

**Not here.** PEERS-EP-01 row 3 (the board over core's *real* `fishballInstance`) was a todo for
F-WIRE; it needs fishball-core beside the board (an integration row), and no such row is planned while
the board is shelved (DESIGN.md, amenities release row). The board now binds core's apiVersion 2
(MULTI-0), so the old version mismatch no longer blocks it. It was not ported. The board export (PLAT-UC-06 E1/E2) was dropped by the user on 2026-11-15.

**Regression.** No row of this area names a fix commit.

### Case-id index

PLAT-UC-06 (main, A1) · PLAT-EP-04 (row 1) · PEERS-EP-01 (row 1) · PEERS-EP-02 (row 1) · PLAT-BVA-01 (rows 1–3) · PEERS-BVA-01 (rows 1–2).
