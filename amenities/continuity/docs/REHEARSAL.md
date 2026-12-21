# Testing and rehearsal

Run these commands from `amenities/continuity` in a checkout with the supported
DSH host packages installed. Results below were measured on 2026-12-21 with
Node `v24.14.0`, DSH `0.3.0-rc.2` and `fishball-shared` `1.3.1`.

```sh
npm test
npm run rehearse
DSH_BIN=/path/to/dsh npm run rehearse:profile
```

The suites are deterministic. They do not require a model credential or a live
Fishball profile. Scripts print JSON to stdout; they do not publish evidence
files, modify a profile or send telemetry.

## 1. Unit and integration tests

`npm test` runs `node --test tests/*.test.mjs`: **38 tests passed, 0 failed**.

| File | Coverage |
| --- | --- |
| `tests/budget.test.mjs` | Exact `E = W - min(O, floor(W/4))`, `S = floor(0.6E)`, `B = min(floor(0.2S), 25,000)` and hard cap arithmetic; 30/22/20/10/10/8 largest-remainder allocation over every integer budget 0–2,000; CJK conservative pricing; Unicode code-point-safe trimming; five-handoff-heading enforcement and retrieval-tail preservation; six-section completeness, order, non-empty bodies and per-section/total caps |
| `tests/transcript.test.mjs` | Multi-step tool turns remain whole and never split a tool call from its result; tool output is represented as a compact marker, not a verbatim user quote; only human `source.kind === 'user'` text enters `userWords`; overlap with recent turns is removed; context-overflow with real tool-result fixtures still uses the six-part rebuild |
| `tests/context.test.mjs` | Flat frontmatter and `key: value` anchor notes; neutral default data-directory resolution and explicit override; unfinished-task selection, unlocked blockers, note line cap and active-only bindings; 8,000-code-point full-state cap and independent memo budget; warning and footer survive extreme space/closed-index overflow; full brief up to 2,500 code points and at most four increases; wrapped and unwrapped task-board storage; ancestor project brief activation plus explicit Space anchors; absolute, `..` traversal and escaping-symlink brief references rejected without revealing content |
| `tests/engine.test.mjs` | Automatic pressure at `0.6E`; below-threshold no-op; context-overflow recovery; manual `compactNow` preserving whole recent turns and earlier wording; malformed handoff fail-closed; covered-event equal-length tamper caught by SHA-256; brief revision and same-revision byte changes rejected; oversized summary trimming; hard cap and strict shrink; invalid policy (`retainTokens: 0`, threshold drift); destination-window pricing on model switch; capacity warnings once per target; caller and agent-maintenance cancellation; unbalanced tool-pair boundary rejected before a lock |
| `tests/ledger.test.mjs` | Read mode never writes; append needs an explicit path; deterministic operation id; duplicate append is idempotent; changed digest produces a new operation; the authorized replacement follows the opt-in ledger append |
| `tests/plugin.test.mjs` | `followCore` → `manager.registerSetup` → three required, non-interpolated context providers at orders 219/221/222; one-shot post-compaction state and one-shot brief delivery only after the matching assistant stream starts; failed/other-agent/non-start events do not consume state; updated brief revision is not reinjected until a new allowed window; restart replays pending successful compaction but not a settled one |

The tests use real `@deepseek-ai/cordis`, `BasicCompactionEngine`, LLM message
constructors and `fishball-shared/instance-follower`. A deterministic fake model
and token meter make outputs and failures reproducible. All temporary files are
created under the OS temporary directory and removed by the test cleanup.

## 2. In-process transaction rehearsal

`npm run rehearse` exercises the real compaction commit transaction in one
Node process against synthetic fixture data. No profile is booted and the fake
model returns a fixed, valid Chinese handoff.

- **Automatic pressure:** `W=22,000`, `O=1,000` → `E=21,000`, `S=12,600`,
  `B=2,520`; section shares `756/554/504/252/252/202`. The surface moves from
  **20,456 to 5,347** tokens in one model call; 34 nodes are covered by the
  six-section checkpoint. Ledger, active Space and task-board markers are all
  present in the rebuild.
- **Manual `compactNow` (the `/compact` and heartbeat path):** `W=50,000`,
  `O=1,000` → effective envelope 49,000 and default retention 10,780 tokens.
  The surface moves from **20,173 to 12,061** tokens. **12 whole recent turns**
  survive on the live surface. An earlier synthetic user sentence is removed
  from the raw surface but appears verbatim in `userWords`.
- **Fail closed:** a responder omitting the required headings returns
  `summary/SUMMARY_SUBSECTIONS_MISSING`; the surface node count remains
  **45 → 45**, the node list is unchanged, zero `compaction/summary` events are
  written and an error-bearing `compaction/end` is journaled.
- **Synthetic fixture rendering:** one valid seven-section brief at revision 2
  (465 code points), one active Space, one ledger entry; Space index 275 code
  points, full state 865 code points, one brief injection of 683 code points
  with its footer present. These numbers are fixture measurements, not a scan of
  any user's data.

## 3. Disposable real-DSH loader probe

`npm run rehearse:profile` invokes the real `dsh` CLI to initialize a new
headless profile under a fresh OS temporary `DSH_HOME`. The child gets a minimal
environment without ambient model API-key variables. The script links only this
checkout and its test-only probe package into that temporary profile and removes
the directory on exit.

Observed on the pinned DSH version:

- initialization exit `0`; run exit `1` as expected for the empty test profile;
- the run stopped with `MISSING_CREDENTIAL` for the headless default route after
  plugin activation, with no test prompt sent to a model;
- probe `probeOk: true`: compaction service constructor
  `SegmentCompactionEngine`, `thresholdRatio: 0.6`, `retainRatio: 0.22`,
  `auto: false` (test overlay), `hasCompactNow: true`, host service
  `dsh-fishball-continuity` and `hasPendingReplay: true`;
- one unrelated base warning was also present: the empty headless test profile's
  permission presets have no default. This is outside the package under test.

The probe establishes that the installed DSH loader accepted the package path,
dependencies, service publication and overlay. It is not a substitute for a
real Fishball profile acceptance run.

## 4. Not established by these checks

1. **Live model quality and token accounting.** A real provider's summary
   quality, usage reporting and cache behavior need a disposable profile and a
   configured model. The tests only establish deterministic behavior.
2. **Hosted child integration and UI.** The real Fishball page, compaction cards,
   menu wiring and hosted child restart lifecycle were not exercised here.
3. **Heartbeat cooldown in real time.** The shared `compactNow` implementation is
   tested, but no real timer was run.
4. **Production rollback.** Checkpoints follow the standard surface replacement
   and compaction event format, but an operator should verify rollback on a
   disposable profile before relying on it in production.
5. **Prompt content quality.** State and pointers are preserved within bounded
   envelopes. The model is still instructed to consult source material before
   asserting exact figures, hashes or prior decisions.
6. **Ledger durability.** The opt-in append test covers one successful,
   single-writer path. It does not establish an atomic relationship between
   the intent record and a later session commit or serialize concurrent writers.
