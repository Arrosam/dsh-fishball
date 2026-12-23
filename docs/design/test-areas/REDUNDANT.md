# Removal ballot — the ten rows approved and removed

Base: local staging `2c325cb16`. The owner approved exactly the ten rows below; they were still duplicates on the merged tests and are gone (2026-12-24). **Everything else stays.** Names below are unique test-title prefixes (omit SDK and requirement prose); each row is one generated or literal case. This is a verified shortlist, not a claim that all ~7,000 cases are distinct.

## fishball-taskboard / project — 8

Both columns are in `amenities/taskboard/tests/project-start-failure-line.test.mjs`.

| Candidate | Keep | Proof |
|---|---|---|
| `PSF-ST-02 header Retry start, frame after` | `PSF-ST-08 header Retry start, idle` | A |
| `PSF-DT-01 header Retry start en` | `PSF-ST-11 header Retry start` | B |
| `PSF-ST-02 Home tile Retry start, frame after` | `PSF-ST-08 Home tile Retry start, idle` | A |
| `PSF-DT-01 Home tile Retry start en` | `PSF-ST-11 Home tile Retry start` | B |
| `PSF-ST-02 Start with brief, frame after` | `PSF-ST-08 Start with brief, idle` | A |
| `PSF-DT-01 Start with brief en` | `PSF-ST-11 Start with brief` | B |
| `PSF-CHAR-02 Home tile Retry start en` | `PSF-NAME-DT-01 refusal with a hint en` | C |
| `PSF-CHAR-02 Home tile Retry start zh` | `PSF-NAME-DT-01 refusal with a hint zh` | C |

- A (219 vs 333): same `sent` request/body and failed handoff → same startFailed frame → `assertStartFailure` (alert, position, exact copy/name and enabled Retry). Survivor then verifies active clears without another request. Keep ST-01: opposite race.
- B (203 vs 352): same 200 failed handoff and immediate assertion before any frame. Explicit English and displayed OS code equal the helper defaults, same non-DOM fixture. Survivor adds active, stale frame and new failure. Keep Chinese: different translation.
- C (481 vs 532): same Home tile, language, 409 `refusal()` and `assertLine` with deleting code + hint, literal project name, sentence and retry. Not the header, stale or network paths.

## fishball-core / tasks — 2

Under `dsh-fishball/packages/core/tests/`; both files independently inspect the same shipped top-level inserts via `corePatchRows()`.

| Candidate | Keep | Why |
|---|---|---|
| `a03-task-local-check.test.mjs:114` A03-STATIC-EP task preset | `t06-attachments.test.mjs:95` T06-R1 + A03 EP/DT patch: preset-fishball-task | Same unique task preset/module/id, FS flags, platform shell activation and foreground-only config, root, compaction and plugin allowlist. T06 also checks exact FS object and equality to main’s compaction. |
| `a03-task-local-check.test.mjs:140` A03-STATIC-EP main preset unchanged | `t06-attachments.test.mjs:126` T06-R1 EP patch: main’s preset-fishball | Same unique main id and exact ordered root, read-only FS, ask-user and compaction list (no shell). Survivor checks module too. |

Keep A03 sandbox, declaration and live execution checks. Keep A03 traceability in T06.

## Wording and removed features: keep unless requirements change

- **watch:** `a01-watch-start.test.mjs` A01-LEGACY-REFUSED / WHOLE / READ. Retired creation still needs single rejection, atomic mixed-batch rejection and reading old persisted cards. None substitutes for the others.
- **manager:** `manager.test.mjs` → `manager/persona.mjs` MGR-SET-EP-04 rows 4 and 11 both forbid escalation wording, but 4 also bans old permission UI and 11 requires high-risk approval guidance. WD-PERSONA-EP-02/04 overlap on supervision but distinguish replacement vs firstRequest.
- **manager / wake:** `manager.test.mjs` → `manager/cases.mjs` MGR-REM-EP-01/02/03 check initial prompt/directory, ordinary session and HTTP 404. `retire-reminders.test.mjs` F01-3 checks registration/forced invocation instead. No proven whole-case substitute.

## Savings if all ten are approved

Taskboard 0.568 s + core **10.508 s under load** = 11.076 summed case-seconds in the supplied logs, **not** wall time. First PSF English row (0.386 s) and first A03 row (10.500 s) may charge one-time setup that moves to the next case (`before` still boots core). Remaining eight total ~0.19 s. Budget **zero guaranteed wall seconds**: no file or host goes away. Recheck on merged sources, especially the changed PSF file; withdraw any row with a new assertion. See [rollout](PLAN.md).
