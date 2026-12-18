# fishball-core tests: manager

Core's one manager session (F-WIRE, DESIGN §20): reminders in the manager (MGR-REM), the singleton and
its setup (MGR-SET), the generated identity (MGR-ID, RFIX-F09), Fishball's model (MGR-MOD), the
R-FIX-CORE review fixes (RFIX-F05…F18, RFIX2, R3-CORE), the persona (MGR-SET-EP-04, WD-PERSONA,
PRESETS-PERSONA), PTC (MGR-PTC), question cards (MGR-QUESTION, MGR-QBATCH, MGR-MERGED, MGR-QVAL,
MGR-QSUM, MGR-QMULTI, MGR-QABOUT) and the pending-request reminder (PEND, PEND-WN, PEND-IDLE). Row index: [USE-CASES.md](<USE-CASES.md>);
entry [../manager.test.mjs](<../manager.test.mjs>).

One module per business area; every module is registration-free (it exports a `register…Cases()`), and the
entry imports and registers each one explicitly, in this order:

| module | business area | rows |
|---|---|---|
| [ptc.mjs](<ptc.mjs>) | programmatic tool calling | MGR-PTC |
| [question-lifecycle.mjs](<question-lifecycle.mjs>) | a card's lifecycle and withdrawal | MGR-QUESTION (offer, cardId, reload/restart, refused steer, withdraw) |
| [question-batching.mjs](<question-batching.mjs>) | several answers / cards in one send | MGR-QBATCH, MGR-MERGED BVA/REG/EP/DT-01/ST-01/ST-02 |
| [question-delivery.mjs](<question-delivery.mjs>) | held delivery and restart (R1–R4) | MGR-MERGED ST-03…05, DT-02…10; MGR-QUESTION partial restart |
| [question-composer.mjs](<question-composer.mjs>) | owner chat messages through the real manager after the native-composer change (R7, 2026-12-11): none settles a card | CARD-COMPOSER-SYS-DT-01 (owner / non-owner × closed block / open header / [skip] block / plain) |
| [manager-session.mjs](<manager-session.mjs>) | the manager session over DSH's agents | RFIX-F05, F06, F18 |
| [reminder-store.mjs](<reminder-store.mjs>) | the reminder store and its bounds | R3-CORE-REM-STORE-BVA-01, RFIX-F07, RFIX2 CREATE/UPDATE/ABOVE-DT/FULL |
| [reminder-delivery.mjs](<reminder-delivery.mjs>) | a reminder coming due | RFIX-F08, RFIX2 DELIVER/ABOVE-ST, RFIX-F15 |
| [cases.mjs](<cases.mjs>) | the booted manager (one scenario: boot A, then boot B after a downtime) | MGR-REM, MGR-SET, MGR-ID, RFIX-F09, MGR-MOD, WD-PERSONA-SYS-01 |
| [persona.mjs](<persona.mjs>) | the persona text | MGR-SET-EP-04, WD-PERSONA, PRESETS-PERSONA, RELAY-PERSONA |
| [question-validation.mjs](<question-validation.mjs>) | what ask_user accepts; the answer summary | MGR-QVAL, MGR-QSUM, MGR-QMULTI, MGR-QABOUT |
| [pending-requests.mjs](<pending-requests.mjs>) | the turn-end reminder of undecided requests (unit) | PEND |
| [pending-notice.mjs](<pending-notice.mjs>) | the reminder's wake notice, its D1 rules and counters (unit) | PEND-WN |
| [clear-session.mjs](<clear-session.mjs>) | clear: Fishball starts over in a fresh session (owner, 2026-12-10); session.clear() in inproc over a fake workspace registry, the service's manager.clearSession() over a bound fake port | CLR-ST-01…07, CLR-DT-01…03, CLR-BVA-01, CLR-SVC-ST-01/02, -EP-01, -DT-01 |
| [pending-idle.mjs](<pending-idle.mjs>) | when the reminder goes: as soon as the manager agent is idle after the latest turn (next tick; the 'agent/status' idle edge of that agent; unit, wake idle trigger) | PEND-IDLE-BVA-01/02, -DT-01/02, -ST-01..05 |

Fixtures (no cases): [ptc-host.mjs](<ptc-host.mjs>) (the in-process host over the installed SDK and the
`ManagerHostWorld` base; `PtcWorld` and `QuestionWorld` override its mount, call and inspect),
[question-fixture.mjs](<question-fixture.mjs>) (`QuestionWorld` and the question oracles),
[inproc.mjs](<inproc.mjs>) and [reminder-fixture.mjs](<reminder-fixture.mjs>) (the reminder words, sizing and
delivery helpers), [pending-world.mjs](<pending-world.mjs>) (the pending-request reminder's unit world under MockTimers, shared by PEND, PEND-WN and PEND-IDLE; wake idle trigger: the fake agent has a `status` and emits 'agent/status'; `settle()` first runs the zero-delay tick, so the older rows keep their facts), [constants.mjs](<constants.mjs>), and the notice journal world of the sibling entries
([notice-world.mjs](<notice-world.mjs>), [notice-fixture.mjs](<notice-fixture.mjs>)).

## Mail triage removed (F02, DESIGN §41.3)

Mail triage is removed without replacement, so the mail-wake (MAIL-*), owner-Stop (MAIL-OWNER-*) and mail-guard
(SEC-M-1-*) rows, their worlds and the fishball-mail-triage producer fixture are gone. What replaces them asserts the
absence, from the F02 requirements only: [../mail-removed.test.mjs](<../mail-removed.test.mjs>) (F02-R1…R4: no mail member,
prompt section, guidance or tool denial; a guard-less host resumes mail history; restarts over journal, queue and log mail
traces mount, import, deliver and wake nothing while ordinary rows recover once; a pre-queue mail notice parked in the
inbox at a crash is dropped on restore, opened natively or by activation (F02-R2-ST-04); a board fact is queued as origin board;
the mail producer is refused wake-invalid), the mail rows of ../wake-ingress-auth.test.mjs (F02-R1-EP-01, F02-R4-DT-01),
../journal-refused-recovery.test.mjs (mail traces in the journal at every size), ../wake-recovery.test.mjs and
../taskboard-rollback.test.mjs (mail journal rows never recover), and F02-CLR-ST-01 in clear-session.mjs (Clear leaves a
cold mail row untouched). [inproc.mjs](<inproc.mjs>) composes the service without mail hooks and takes a
`beforeManager(ctx)` option (F02-R1-ST-02 withdraws the tools service's guard there).

## Clear (2026-12-10)

From the owner's decision only, and its update (2d1ff891: hook cancel, joins while opening, folder
first), in [clear-session.mjs](<clear-session.mjs>). [inproc.mjs](<inproc.mjs>) takes a
`workspaceRegistry` option and a `service` option (core's manager service composed around the session as the main row does); the rows provide a fake of dsh-workspace's public API (`create(path)` → `{sessionIds,
attachSession}`, `archiveSession(id, options)`) that logs each call with the id `chat.json` names at that moment, and spy on
the live agent's `cancel` / `whenIdle`.
- -ST-01: a running turn is cancelled `{kind: 'hook', reason: 'fishball-clear'}` and awaited idle; while it is not idle `chat.json` is unchanged and
  nothing is archived; every archive sees the new id recorded and gets `{stopActivity: true}`; the fresh session (prefix
  `session-fishball-`, a new id) is created, attached after the archives, returned, and `sessionId()` / `activate()` name it.
- -DT-01: an idle manager is not cancelled; on a fresh home (no `chat.json`, no folder) `<home>/fishball/assistant` exists
  before `workspaceRegistry.create` and only its members are archived.
- -BVA-01: members empty / the old manager only / the old manager twice plus others → each id once, never the new id.
- -DT-02: `WorkspaceUnknownSessionError` is ignored without a warning naming the id; another rejection is warned; neither
  (nor every archive failing) fails the clear. -DT-03: a registry without `create`, `archiveSession` or both, or none at all
  → TypeError, no cancel, `chat.json` unchanged.
- -ST-02 clear twice; -ST-03 a restart resumes the fresh id; -ST-04 two concurrent clears, or a second clear while the first
  is opening the fresh session (agents.create held) → one agent, one create, one record switch; -ST-05 activate / activateAttached during the switch wait and return the fresh agent; -ST-06 onChange hears
  undefined then the new id, never the old; -ST-07 after close → ManagerSessionError `chat-unavailable`.
- CLR-SVC: clearSession waits for markReady, resolves to the id of the agent clear returned; after close, or pending at
  close (before ready or in clear), it rejects ExtensionError `closed` naming `manager.clearSession` (a pending
  ensureSession still names `manager.ensureSession`). -ST-02 uses a loader-traced producer. The old untraced
  fixture failed with an unhandled `manager.notify: wake-invalid` before the race could run. The first queued
  notice starts a turn. Private clear unbinds the driver and waits at the old agent's stop/idle barrier.
  A second notice returns `queued` while that barrier is held; after release only the fresh session receives it.
  The test holds no persistence flush, and notify does not activate a manager directly.
  -ST-03 holds archive after retirement; a late setup mounts only on the fresh agent. -ST-04 holds workspace
  attachment; clear waits for the original ensure to finish before switching the durable and public id.

## How it is observed

- **System rows**: one fishball-test-helpers `scenario` over one home with two boots of the current DSH,
  core installed ([../support/core-world.mjs](<../support/core-world.mjs>)), the scripted model as DSH's
  default. Facts: DSH's session controller and persistence, settings, agent presets, the scripted
  model's requests, the owner routes, core's guard report. The generated id is seen as the `agent_id`
  core's Connect passes to a metadata-only target (fishball-test-helpers/fake-connector `startFakeTarget`).
  The first case that reads the facts (MGR-REM-EP-01) carries the scenario's whole cost (two DSH boots and
  the downtime the missed reminder needs); every other system case reads the same facts at no cost.
- **In-process rows** ([inproc.mjs](<inproc.mjs>), [ptc-host.mjs](<ptc-host.mjs>)): the current DSH's real
  parts by name; core's manager modules imported bound to that DSH. Fakes: the model adapter only.
- **Persona rows**: PERSONA_ROLE as published.

## Slimmed (R3 phase 2, 2026-12-05)

Merged rows keep every requirement id in their name, so `--test-name-pattern=<ID>` still finds them:

- MGR-QUESTION "a four-question batch …" → MGR-QBATCH-BVA-01 4 of 4 (which now also checks the replay and
  that filing fabricates no input); "singleton submissions in order" → MGR-QBATCH-ST-01 (each send is one
  model turn; its refusals are MGR-QBATCH-DT-01's partitions); "an answer accepted during a live turn comes
  back after a clean restart" → MGR-MERGED-ST-03 (its card B is that free-text card).
- MGR-MERGED-REG-B3 idle 2 / 3 → MGR-MERGED-BVA-01 2 / 3 cards (the model-turn check moved there); busy 3 →
  MGR-MERGED-ST-01 (now 3 cards); busy 2 → MGR-MERGED-ST-04 (its {B, C} send).
- MGR-QSUM-DT-01 one question and MGR-QMULTI-BVA-02 answers share one table (every label count, custom,
  skip on single and multi choice); MGR-QVAL-DT-01 / MGR-QMULTI-DT-02 "through DSH" share one world.
- RFIX-F07-EP-01 "over the byte limit" → R3-CORE-REM-STORE-BVA-01 row 2 (maxBytes + 1 is its boundary);
  "missing file" → row 4 (which now also creates). RFIX-F08-ST-01 "idle → admitted" → RFIX2-DELIVER-ST-01
  one-shot (also: admitted as source kind "schedule"); RFIX-F08-ST-02 "recurring" → RFIX2-DELIVER-ST-01
  recurring. RFIX2-ABOVE-DT-01's five rows are subtests of one store above 90%.
- PEND-EP-01 plan and PEND-ST-01 "no answers sent" → PEND-UC-01; PEND-DT-02 completed → PEND-DT-01 work user.
- Fixed sleeps in RFIX-F08 replaced by positive anchors (pending recorded, one-shot removed) plus a quiet
  window; the scenario polls every 250 ms and waits only the missed reminder's delay while DSH is down.

## UX-POLISH rows (2026-11-29)

[question-validation.mjs](<question-validation.mjs>), from the lead's
requirements R1 and R2 only: MGR-QVAL-EP-01 (one partition per validation rule, the exact
`<path>: <rule>` problem), -DT-01 (every problem of one call listed with "; ", nothing filed; the same message
through DSH's tool batch), -UC-01 (the message's example is itself a valid call), -EP-02 (valid inputs:
extra fields, optional parts, empty options), and MGR-QSUM-DT-01 (the answer summary: labels / custom /
both / skipped, trimmed custom, question order). The manager's own `ask_user` is looked up in its scope
(`ctx.tools.get('ask_user', manager)`) in the booted world of [question-fixture.mjs](<question-fixture.mjs>); the
MGR-QUESTION rows now expect the summary, a blank line and the unchanged envelope as the last line
(`expectUserAnswer`), including after a refused enqueue is retried and after restart recovery.

## Batched question answers (2026-11-29)

From the user's requirements R8 and R9 only, in the question suites, MGR-QBATCH (8 cases): -BVA-01 (one POST naming 1, 2, 3 or all 4 pending questions is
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
the question suites, MGR-MERGED (28 cases): one POST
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
camelCase `multiSelect`, which was dropped), in [question-validation.mjs](<question-validation.mjs>), MGR-QMULTI (11 cases,
33 rows): -EP-01 the offered description names "multi_select: true" and that selected lists every ticked option; -EP-02 / -BVA-01 / -DT-01 /
-DT-02 an own key `multiSelect` (any value, any index, also through DSH's tool batch) is refused with
"questions[<i>].multiSelect: not a field; use multi_select", after a multi_select problem and before approve / request
problems, nothing filed; -EP-03 other unknown fields are still accepted and dropped; -BVA-02 a 5-option multi_select card
is listed with multi_select: true and answered with 1 / 2 / 5 labels, labels + custom, or a skip, each delivered as
"Answered: <q> → A, B" + the envelope; -DT-03 duplicate / unknown labels and 2 labels on a single-choice question are refused.
Already covered before this fix: multi_select must be a boolean (MGR-QVAL-EP-01), true / false accepted (MGR-QVAL-EP-02), the
two-label summary (MGR-QSUM-DT-01), a multi-select batch answer with both labels (MGR-QUESTION, `batchAnswers`), approve on a
multi_select question refused (HR-SHAPE-EP-01).

## Wake prompt optimization (2026-12-08)

From the lead's requirements R1 (the reminder's wake notice) and decisions D1 / D2 only:
- [pending-notice.mjs](<pending-notice.mjs>), PEND-WN (unit, the optional ports `cards()`, `targets.toolName`,
  `now()` on a fake clock): -UC-01 the whole notice (exact headline, Why now, Clears when, numbered items
  with kind, quoted target and title, waiting age, reminded count, approvalId/questionId, offer, detail
  line, Answer-with call naming sessionId / id / offerId, lettered options, the quiet exit); -EP-01 the
  callable name (no port / undefined → raw name; a qualified name); -EP-02 quoted untrusted text; -DT-01
  D1(a) arrival (BVA `at` = turn start − 1 / = / + 1; offerId carried by this turn's batch; only arrivals →
  no notify); -DT-02 D1(b) linked cards (about, approve request, other session, other request, unrelated
  card, every request asked → no notify, answered → listed again); -DT-03 Why now by admitted sources;
  -DT-04 options by kinds present × open card; -ST-01 the set count k and per-request count r over turns
  (repeat, set change, gone and back, asked then answered); -ST-02 a restart resets them.
- [question-validation.mjs](<question-validation.mjs>), MGR-QABOUT: ask_user's optional `about` (malformed →
  "questions[i].about: must be {sessionId, requestId}, both non-empty strings"; valid; in the schema; kept
  across a reload).
- The PEND rows moved their world to [pending-world.mjs](<pending-world.mjs>); their facts still hold under the
  new text (each request's first line carries target, session, quoted title, kind and id).

## Answers after the native-composer change (R7, 2026-12-11)

Approach D's composer parsing is gone: an admitted owner message settles nothing, with an `[ask:<cardId>/<questionId>]`
block or without one (CARD-COMPOSER-SYS-DT-01); answers arrive only through the POST answer route (the MGR-QUESTION /
MGR-QBATCH / MGR-MERGED rows). `busy()` in [question-fixture.mjs](<question-fixture.mjs>) still keeps the manager
busy with a NON-OWNER message. The description rows follow R7: MGR-QBATCH-EP-01 asks for "each send answering one
question, others possibly still pending" (R9's "never its own message" is superseded: each send is one question's own
message), MGR-MERGED-EP-02 for no `[ask:`, `[skip]` or `[/ask]` in the description and the guidance, the envelope's
words and user messages, and (description) that a message without the envelope answers nothing. The shared prose
patterns are ../asks/constants.mjs's ANSWER_PROSE; the store-level rows are ../asks/composer.mjs.

## Regression rows

RFIX2 (the 90% create/update bound, fix 9c1a2057): `node scripts/test.mjs fishball-core --against=08c81c9f --
--test-name-pattern=RFIX2` fails the over-the-bound rows (CREATE-BVA-01 boundary+1 and 91%,
UPDATE-BVA-01 boundary+1 and 91%, ABOVE-DT-01 "grow by one byte" and "create": "was not refused
schedule-store-full") and passes the at-or-under rows. constants.mjs imports core's contracts and
fishball-shared's ui-seam as namespaces so these rows still load on a commit older than WATCHDOG and
SEAM_TARGETS.

## Not ported

The todo rows MGR-SET-ST-03, MGR-MOD-EP-01, -ST-07, -ST-08 (their requirement names no observable
outcome) are retired.
