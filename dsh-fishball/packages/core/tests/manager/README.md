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
| [r3-reminder-store.mjs](<r3-reminder-store.mjs>) | R3-CORE-REM-STORE-BVA-01 (the store is read with a bound: maxBytes / maxBytes + 1 / endless FIFO / missing; in-process) |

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

## Merged send (2026-11-30)

From the user's requirements F, G, I and the final delivery rules R1–R4 (2026-11-30) only, in
[question-cards.mjs](<question-cards.mjs>) (registered by `../manager.test.mjs`), MGR-MERGED (28 cases): one POST
`{cards: [{cardId, answers}, …]}` is ONE request, accepted all-or-nothing, delivered as ONE ordinary user message
whatever the number of cards (every card's "Answered: … / Skipped: …" lines in request order, each in question order, a
blank line, then the envelope `{cards: [...]}`).
- -BVA-01 (1, 2, 3 cards), -REG-B3 (2 and 3 cards, idle and busy manager: one admitted message with every card),
  -REG-B2 (only the confirmed answers; the rest stay pending and answer later in one more message), -EP-01 (the legacy
  `{cardId, answers}` is a one-card batch with the same envelope; a body with neither is refused), -DT-01 (one bad card
  beside a good one refuses the whole batch: 404 unknown-target / 409 expired / 409 already-settled / 400
  invalid-arguments; nothing is claimed), -ST-01 (an exact retry of a queued batch adds nothing), -ST-02 (withdraw
  reports a queued batch's questions answered / skipped), -EP-02 (description and persona: one combined message per
  send, grouped by cardId with question ids).
- R1 -ST-04: sends made while the manager is busy are admitted at the running turn's next step, each its own message,
  in send order. R2 -DT-05: DSH's Stop (cancel keeping the inbox) or a model error while the message waits leaves it
  queued and off the pile; the next send wakes the manager and both arrive once. R3 (given back, with
  `returnedAnswers [{id, selected, custom?, returnedAt}]`; a re-send clears them): -DT-03 a cancel that clears DSH's
  queue, and the message removed from the queue; -DT-02 the claiming turn ends by user Stop / owner teardown before
  admitting it; -ST-03 / -ST-05 after a clean restart (one batch, and three separate sends with only one re-sent). R4
  -DT-06: a steer DSH refuses → 409 operation-failed, nothing queued, the cards stay pending without returnedAnswers.
  -DT-04: after the manager is replaced (a restart without `<home>/fishball/chat.json`), the new manager's own send arrives.
- -DT-07: an answer waiting in DSH's queue edited in place (`inbox.replace`, same id) is not given back and is admitted
  once. -DT-08: a new send made first thing after a restart that gives back an older one is delivered once and never
  given back. -DT-09: DSH's `sessions.flush` rejecting once after the steer still answers 200 ok; nothing is given
  back; admitted once. -DT-10: a re-send of returned answers that DSH refuses (409 operation-failed) leaves the card on
  the pile with the same returnedAnswers; a later re-send clears them.

The MGR-QUESTION / MGR-QBATCH / MGR-QSUM rows expect the `{cards}` envelope (`expectUserAnswer` is the one-card case of
`expectCombinedAnswer`); the MGR-QUESTION restart rows now expect the answers back as returnedAnswers after a clean
restart (R3(c)) and the enqueue row a refused steer (R4).

## Multi-choice questions (2026-12-01)

From the lead's requirements R1–R4 of fix-ask-user-multiselect only (the model had called ask_user with the connector's
camelCase `multiSelect`, which was dropped), in [question-multiselect.mjs](<question-multiselect.mjs>) (registered by
`../manager.test.mjs`, reusing [question-validation.mjs](<question-validation.mjs>)'s helpers), MGR-QMULTI (11 cases,
33 rows): -EP-01 the offered description names "multi_select: true" and that selected lists every ticked option; -EP-02 / -BVA-01 / -DT-01 /
-DT-02 an own key `multiSelect` (any value, any index, also through DSH's tool batch) is refused with
"questions[<i>].multiSelect: not a field; use multi_select", after a multi_select problem and before approve / request
problems, nothing filed; -EP-03 other unknown fields are still accepted and dropped; -BVA-02 a 5-option multi_select card
is listed with multi_select: true and answered with 1 / 2 / 5 labels, labels + custom, or a skip, each delivered as
"Answered: <q> → A, B" + the envelope; -DT-03 duplicate / unknown labels and 2 labels on a single-choice question are refused.
Already covered before this fix: multi_select must be a boolean (MGR-QVAL-EP-01), true / false accepted (MGR-QVAL-EP-02), the
two-label summary (MGR-QSUM-DT-01), a multi-select batch answer with both labels (MGR-QUESTION, `batchAnswers`), approve on a
multi_select question refused (HR-SHAPE-EP-01).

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
