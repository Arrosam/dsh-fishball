# fishball-core tests: manager

Core's one manager session (F-WIRE, DESIGN §20): reminders in the manager (MGR-REM), the singleton and
its setup (MGR-SET), the generated identity (MGR-ID, RFIX-F09), Fishball's model (MGR-MOD), the
R-FIX-CORE review fixes (RFIX-F05…F18, RFIX2) and the Watchdog persona (WD-PERSONA). Row index:
[USE-CASES.md](<USE-CASES.md>); entry [../manager.test.mjs](<../manager.test.mjs>).

| file | rows |
|---|---|
| [cases.mjs](<cases.mjs>) | MGR-REM, MGR-SET, MGR-ID, RFIX-F09, MGR-MOD (one scenario: boot A, then boot B after a downtime) |
| [rfix.mjs](<rfix.mjs>), [rfix2.mjs](<rfix2.mjs>) | RFIX-F05..F18, RFIX2-* (in-process, [inproc.mjs](<inproc.mjs>)) |
| [watchdog-persona.mjs](<watchdog-persona.mjs>) | WD-PERSONA-* |

## How it is observed

- **System rows**: one fishball-test-helpers `scenario` over one home with two boots of the current DSH,
  core installed ([../support/core-world.mjs](<../support/core-world.mjs>)), the scripted model as DSH's
  default. Facts: DSH's session controller and persistence, settings, agent presets, the scripted
  model's requests, the owner routes, core's guard report. The generated id is seen as the `agent_id`
  core's Connect passes to a metadata-only target (fishball-test-helpers/fake-connector `startFakeTarget`).
- **In-process rows** ([inproc.mjs](<inproc.mjs>)): the current DSH's real parts (cordis, sessions with
  JSONL persistence, agent loop, tools, llm) by name (fishball-test-helpers/dsh `importDsh`); core's
  manager modules imported bound to that DSH (`importBound`). Fakes: the model adapter only.
- **Persona rows**: PERSONA_ROLE as published. WD-PERSONA-ST-01 reads the persona before the Watchdog
  change with `git archive` of core's own folder at the parent of the commit that brought WATCHDOG into
  persona.js; fishball-shared is linked by name for its imports.

## UX-POLISH rows (2026-11-29)

[question-validation.mjs](<question-validation.mjs>) (registered by `../manager.test.mjs`), from the lead's
requirements R1 and R2 only: MGR-QVAL-EP-01 (one partition per validation rule, the exact
`<path>: <rule>` problem), -DT-01 (every problem of one call listed with "; ", nothing filed; the same message
through DSH's tool batch), -UC-01 (the message's example is itself a valid call), -EP-02 (valid inputs:
extra fields, optional parts, empty options), and MGR-QSUM-DT-01 (the answer summary: labels / custom /
both / skipped, trimmed custom, question order). The manager's own `ask_user` is looked up in its scope
(`ctx.tools.get('ask_user', manager)`) in the booted world of [question-cards.mjs](<question-cards.mjs>), whose
MGR-QUESTION rows now expect the summary, a blank line and the unchanged envelope as the last line
(`expectUserAnswer`), including after a refused enqueue is retried and after restart recovery.

## Batched question answers (2026-11-29)

From the user's requirements R8 and R9 only, in [question-cards.mjs](<question-cards.mjs>) (registered by
`../manager.test.mjs`), MGR-QBATCH (8 cases): -BVA-01 (one POST naming 1, 2, 3 or all 4 pending questions is
accepted and queues ONE user message: summary lines in question order, a blank line, the envelope with those
answers in question order), -ST-01 (some first, the rest later; replays refused already-settled), -DT-01 (an
answered question in the request -> already-settled, a withdrawn one -> expired, unknown id / duplicate id /
malformed / empty -> invalid-arguments; nothing changes or is sent), -DT-02 (while the manager is busy: an
identical retry of a queued reply is a retry, a part of it or a queued question beside a pending one is
already-settled, the rest is queued too; exactly two messages arrive), -EP-01 (the ask_user description and the
persona name the cardId, say the answers come later, usually together, the rest possibly later, empty = skipped,
and no longer say each answer is its own message). The older MGR-QUESTION rows stay valid: a one-question send
and the legacy full batch are subsets.

## Regression rows

RFIX2 (the 90% create/update bound, fix 9c1a2057): `node scripts/test.mjs fishball-core --against=08c81c9f --
--test-name-pattern=RFIX2` fails the six over-the-bound rows (CREATE-BVA-01 boundary+1 and 91%,
UPDATE-BVA-01 boundary+1 and 91%, ABOVE-DT-01 grow by one byte and create: "was not refused
schedule-store-full") and passes the at-or-under rows; the normal run passes all 16. constants.mjs
imports core's contracts and fishball-shared's ui-seam as namespaces so these rows still load on a commit
older than WATCHDOG and SEAM_TARGETS.

## Not ported

The todo rows MGR-SET-ST-03, MGR-MOD-EP-01, -ST-07, -ST-08 (their requirement names no observable
outcome) are retired.
