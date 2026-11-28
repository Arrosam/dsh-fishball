# fishball-board's tests

The package's own tests (docs/testing/README.md). fishball-board is shelved from 1.0.0-alpha.1
(SHELVE-BOARD, 2026-11-18) but still in this repository and still shipped inside the umbrella; these
rows keep its row-level behaviour pinned. Run them with

```bash
node scripts/test.mjs fishball-board
```

| entry | area | what it covers |
|---|---|---|
| `peers.test.mjs` | [peers/](<peers/cases.mjs>) | FEAT-PEERS: the board without core or with an older instance (`fishball-core-missing`, boot ok, does nothing), with a compatible fake core (apiVersion 2: its manager setup and manager-scope tools), the row surface (no `Config`; only the `fishball-board-search` prompt section), the 30-day visibility window and the append-only archive |
| `refs.test.mjs` | [refs/](<refs/cases.mjs>) | REFS-0: target-qualified session refs `ses:<targetId>:<sessionId>` in `waitingOn` and `about` links (`waiting-target`, `link-invalid`), pre-change bare `ses:<id>` values kept readable and restatable, and board_write's parameter descriptions |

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
and apiVersion === 2 → the manager setup; otherwise → no core), and a direct check (PEERS-ROW-01 row 1:
the user's decision of 2026-11-28 removed the board's settings and cancelled the B5 context block, so
the row module exports exactly `{name: 'fishball-board', inject: ['tools'], apply}`, no `Config`, and the
manager scope gets the `fishball-board-search` section and no system-prompt context). No ST rows (no
states to walk). 11 cases.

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

PLAT-UC-06 (main, A1) · PLAT-EP-04 (row 1) · PEERS-EP-01 (row 1) · PEERS-EP-02 (row 1) · PLAT-BVA-01 (rows 1–3) · PEERS-BVA-01 (rows 1–2) · PEERS-ROW-01 (row 1).

## refs

Written 2026-11-28 from the requirement REFS-0 (the user's decision that day: one Fishball manages
several DSH targets, so a session ref carries the target id) and fishball-core's target id contract
(`contracts/targets.d.ts` `TargetId`, `contracts/constants.js` `TARGETS.parentId` / `TARGETS.id`:
exactly `parent`, or `t-` and 16 lowercase base32 characters), black-box: no file of `src/` or
`index.js` was read. A session ref is `ses:<targetId>:<sessionId>` (the session id opaque, non-empty,
may contain `:`); `waitingOn` is `user` or such a ref, else `waiting-target`; a session link needs
relation `about` and a well-formed ref, else `link-invalid`; a value already stored on that card (a
bare legacy `ses:<id>`) may be restated or omitted and is kept, only a value new to that card follows
the grammar. Values and their sources: [refs/constants.mjs](<refs/constants.mjs>).

**Techniques.** Equivalence Partitioning (REFS-EP-01 rows 1–19: `waitingOn` forms, accepted
`user`, `parent` / `t-<16>` refs and opaque session ids, refused bare legacy, `ses:`, unknown or
case-folded target words, `T-`, uppercase or `0`/`1`/`8`/`9` in the 16 characters, and row 19 an absent `waitingOn` (§3: required when
waiting; the review's B1); REFS-EP-02 rows 1–8:
session links, `about` vs `source` / `blocks` and malformed refs), Boundary Value Analysis
(REFS-BVA-01 rows 1–6: `t-` + 15 / 16 / 17 characters, for `waitingOn` and a link; REFS-BVA-02 rows
1–6: session id empty vs one character), Decision Table (REFS-DT-01 rows 0–12: ref form, qualified or
bare, × value new to the card or already stored on it, restated or omitted → accepted /
`waiting-target` / `link-invalid`; row 0 is the precondition, the seeded card reads back unchanged;
row 10 the all-or-nothing rule; rows 11–12: a value stored on another card is new to this one),
State Transition (REFS-ST-01 row 1: a legacy waiting card restated → ok; → in_progress → ok,
`waitingOn` dropped; → waiting on the same bare ref → `waiting-target`; → waiting with `waitingOn` omitted →
`waiting-target`; → waiting on a qualified ref → ok), and a direct check (REFS-DOC-01 rows 1–2: board_write's registered `waitingOn` / `links` parameter
descriptions name `ses:<targetId>:<sessionId>`). 55 cases.

**How it is observed.** The peers world ([peers/world.mjs](<peers/world.mjs>)), tools run as the
manager. A pre-change card is seeded by writing `<home>/fishball-board/board.json`
(`{v: 1, cards, archiveBytes: 0}`, no archive) before the row loads. "Accepted" is no `ok: false` and
board_read returning the value verbatim; "refused" is exactly `{ok: false, code}` with board_read
unchanged.

**Regression.** No row of this area names a fix commit.

### Case-id index

REFS-EP-01 (rows 1–19) · REFS-EP-02 (rows 1–8) · REFS-BVA-01 (rows 1–6) · REFS-BVA-02 (rows 1–6) · REFS-DT-01 (rows 0–12) · REFS-ST-01 (row 1) · REFS-DOC-01 (rows 1–2).
