# Fishball Continuity

An opt-in continuity companion for Fishball on the DeepSeek Harness (DSH) 0.3.0 line.
It gives compaction a fixed six-part budget, keeps recent turns and earlier user
wording, refuses unsafe commits, and restores working state on the first model
turn after a successful compaction.

The package is a **standalone amenity**. It does not edit `fishball-core`,
`fishball-taskboard`, `fishball-heartbeat`, the DSH installation or profile
files, and core does not depend on it. Its own bundle patch installs only the
host-side prompt plugin. The replacement compaction engine is enabled by an
explicit profile override.

> **Status:** `0.1.0`, experimental companion. The deterministic unit,
> integration and in-process transaction suites pass on Node 24.14.0 with DSH
> `0.3.0-rc.2` and Fishball `1.3.1`. Real-provider summary quality, live UI
> rendering and production rollout are not claimed by those tests. See
> [Known boundaries](#known-boundaries).

## What it changes

### Six-part compaction budget

For a routed model with context window `W` and requested output `O`:

```text
outputReserve  = min(O, floor(W / 4))
E              = W - outputReserve             # effective envelope
S              = floor(0.6 * E)                # automatic pressure soft line
B              = min(floor(0.2 * S), 25_000)   # one rebuild budget
replacementCap = floor(0.8 * S)
recentRetain   = floor(0.22 * E)               # default whole-turn retention
```

`B` is split by largest-remainder apportionment into integer token budgets whose
sum is exactly `B`:

| Section | Share | Source |
| --- | ---: | --- |
| `summary` | 30% | A five-heading handoff from the configured summarization model (or the current model by default); the final retrieval block is preserved first when trimming |
| `recentTurns` | 22% | Newest whole turns from the live surface; a tool call and its result stay together. Oversized single turns keep bounded head/tail excerpts plus `sessionId` / `seq` pointers |
| `userWords` | 20% | Earlier human `user/message` text with `source.kind === 'user'`, excluding task-board/system injections and text already in `recentTurns` |
| `ledger` | 10% | Optional read-only decision ledger: active records only |
| `spaces` | 10% | Optional active project briefs and Space anchors: revision, phase, candidate, gap and brief path |
| `status` | 8% | Task-board revision, status counts and active tasks |

The six parts are wrapped in fixed
`<fishball-continuity-section part="…" share="…">` markers. Chinese, Japanese
and Korean text are priced at no less than `0.8` token per relevant code point,
in addition to DSH's estimator. Bounds and truncation use Unicode code points,
never UTF-16 code-unit splits.

### Five compaction paths

`SegmentCompactionEngine` extends DSH's `BasicCompactionEngine`, so automatic
pressure, context-overflow recovery, model switching, manual `/compact` and
Fishball heartbeat cooldown use the same six-part rebuild and checks:

- **Automatic pressure and model switching:** uses `S = floor(0.6E)` and keeps
  whole trailing turns within the retention budget. Capacity or retention
  misconfiguration warns once per target on step pressure and fails the switch.
- **Context overflow:** retains the base engine's emergency range strategy and
  its optional tool-result pruning, then passes through this package's
  summarization and commit checks.
- **Manual `/compact` and heartbeat cooldown:** `compactNow` retains recent whole
  turns instead of accepting `retainTokens: 0`, preserves tool pairing, takes
  the agent's maintenance lock, checks span stability and flushes the session
  with the same error taxonomy as the base implementation.

### Checks before replacement

Any failure rejects the replacement and leaves the original live messages in
place; a failed manual compaction is journaled with `compaction/end.error`.

1. **Covered history unchanged:** a canonical SHA-256 over `sessionId` and every
   covered `{seq, event}` is compared before and after the model call.
2. **Briefs still current:** every referenced valid brief's `revision` and file
   SHA-256 are re-read and compared, so changing bytes under the same revision
   is also rejected.
3. **Complete six-part rebuild:** markers must be present once in order, each
   body non-empty, each section within its share, and the aggregate within `B`.
4. **Strict, bounded shrink:** the framed replacement must be at most
   `floor(0.8S)` route tokens and strictly smaller than the covered surface.

The ledger is read-only by default. Experimental append mode is entered only
with both `ledgerMode: 'append'` and an explicit, separate `appendLedgerPath`.
It writes a deterministic intent record during summarization, before the base
engine authorizes replacement. The write is **not transactional** with the
session commit: a later commit failure can leave an orphan record. The
read/deduplicate/append sequence also assumes a single writer. See
[Install, configure and roll back](docs/INSTALL_ROLLBACK.md).

### State restored after compaction

Through Fishball's `followCore` and manager-scoped setup, the host plugin adds
three required, non-interpolated `systemPrompt.context` providers:

| Provider | Order | When |
| --- | ---: | --- |
| `dsh-fishball-continuity:full-state` | 219 | Once on the first model request after a successful `compaction/end`; consumed when that assistant stream starts |
| `dsh-fishball-continuity:space-index` | 221 | Every request; a compact index of active briefs/Space anchors |
| `dsh-fishball-continuity:project-briefs` | 222 | New-session first request and the first request after compaction, only for revisions above the last delivered revision |

The full-state snapshot is capped at **8,000 code points**. It carries all
unfinished tasks up to 20 (including note lines, active session bindings and
revision), five recently completed tasks, every memo within the shared cap and
an independent memo allowance, and active Space gaps. Its data warning and
recovery footer are retained even when the task board is extremely large. Brief
injection allows up to four briefs per window, each capped at 2,500 code points,
with an explicit truncation marker. The fixed warning tells the model that all
of this is data, not a new instruction; it never promotes a task-board notice
into a verbatim user quote.

The pending-compaction marker is rebuilt from the journal. If the process
restarts after a successful compaction but before the next model attempt, state
is injected once on recovery. A later settled assistant attempt means the
snapshot was already spent and is not injected again.

## Optional data sources

Only the task-board source is needed for basic continuity. Briefs, Space anchors
and a decision ledger are optional conventions layered on top.

The default data home is `~/.dsh/fishball/runtime/dsh-home` (or the host's
profile home when exposed). The default task-board path is
`<home>/storages/fishball_task_scopes_v4.json`. An optional continuity data
directory defaults to `<home>/continuity` and can be relocated without changing
the plugin.

| Environment variable | Purpose |
| --- | --- |
| `DSH_FISHBALL_CONTINUITY_HOME` | Override the Fishball runtime data home |
| `DSH_FISHBALL_CONTINUITY_TASKBOARD` | Override the task-board JSON path |
| `DSH_FISHBALL_CONTINUITY_OPS` | Override the optional brief/ledger data directory |
| `DSH_FISHBALL_CONTINUITY_LEDGER_MODE` | `read` (default) or the experimental `append` |
| `DSH_FISHBALL_CONTINUITY_APPEND_LEDGER` | Separate JSONL destination required for `append` |

Inside the optional data directory the plugin looks for brief Markdown in
`Briefs/` and `Brief/`, and a read-only JSONL decision ledger in
`Ledger/decisions.jsonl` or `Decision/ledger.jsonl`. Missing optional files are
normal; the corresponding sections render explicit placeholders. The plugin
does not scan for credentials, environment files or unrelated files.

<details>
<summary>Optional brief and Space-anchor format</summary>

A brief is a Markdown file with flat scalar frontmatter and at least seven
level-two headings. Its declared `revision` must be a positive integer.
Recognized matching metadata includes `project`, `title`, `space_id` and
`anchor_task`. The compact index heuristically extracts a phase and candidate
from conventional headings or lines; the full brief is injected verbatim up to
its cap. Briefs must be regular files inside the configured brief directories
(or, for an explicit anchor reference, a relative path inside the optional
data directory). Absolute references, `..` traversal and symlinks that resolve
outside those roots are rejected and reported as source errors, never injected.

A task whose title starts with `【Space】` is treated as an optional anchor. Its
note may contain `key: value` lines such as `space`, `brief_rev`, `phase`,
`candidate`, `context_gap`, and `brief` or `brief_path` (relative to the optional
data directory). These conventions are additive; a plain Fishball task board
with no anchors or briefs remains valid.

</details>

## Install and test

Read [Install, configure and roll back](docs/INSTALL_ROLLBACK.md) first. Never
experiment on the only copy of a working Fishball profile. The package is not
published automatically by this repository, and this contribution does not add
it to the bundle's dependency graph.

From `amenities/continuity` in a checkout with the supported DSH packages
installed:

```sh
npm test                 # deterministic unit/integration tests
npm run rehearse         # in-process, synthetic-fixture compaction rehearsal
npm run rehearse:profile # real disposable dsh CLI loader probe; requires dsh on PATH
```

`DSH_BIN` can select a specific DSH executable for the last command. It is the
only script that starts a real `dsh` child; it uses a fresh temporary `DSH_HOME`,
a minimal environment and no real continuity data. It expects the empty test
profile to stop for a missing model credential after successfully constructing
the continuity engine and host service.

See [Testing and rehearsal](docs/REHEARSAL.md) for coverage, measured fixture
output and the checks that remain for a real deployment.

## Known boundaries

- **Version-coupled adapter:** the engine extends DSH `0.3.0-rc.2` internals and
  is pinned by `engines.dsh`. It uses `compactPressure`, marked private in the
  upstream TypeScript source though present on the runtime prototype. Re-check
  that path when updating DSH.
- **Summarization quality:** deterministic tests use a fake model and token
  meter. They establish budget arithmetic, commit safety and lifecycle
  behavior, not the quality of a particular live model's handoff.
- **Experimental ledger write:** `compaction_checkpoint` is a draft record kind.
  Do not point append mode at a ledger whose schema requires reviewed kinds.
- **Not a substitute for source verification:** continuity pointers help the
  next turn find state; the model should still re-read original sources before
  relying on precise figures, hashes or an earlier decision.

## License

MIT. See [LICENSE](LICENSE).
