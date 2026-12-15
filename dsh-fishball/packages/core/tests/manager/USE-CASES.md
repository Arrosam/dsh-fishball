# F-WIRE manager acceptance (reminders, singleton, identity, model)

Authority: `.runtime/f-wire-interface.md` (historical local design note, fixed 2026-11-16),
DESIGN.md §20, R-FB-02, R-FB-13, R-ID-10, R-OA-22 (`agent_id`), the V2 reminder rules core keeps
"unchanged" (docs/slim-native-design.md T10) and the session route X1a
(docs/plugins/instance-extension-points.md). Black box: core runs as an installed bundle in a real
standalone DSH (`world.mjs` in the original suite); no connector, instance or hosted child. The scripted model
(test/support/fixtures/fake-llm.mjs) is DSH's default model and drives the manager's tool calls.

One scenario per SDK, two boots of one home under the repo's TEST_HOMES (os.tmpdir()):
**A** (first start) and **B** (next start, after a 12 s downtime).

| Row | Technique | Steps | Oracle |
| --- | --- | --- | --- |
| PEND-UC-01 (+ PEND-EP-01 plan, PEND-ST-01 no answers sent) | UC (R3, 2026-11-30) | a work turn ends with a permission, a question and a plan review undecided | one notify {pluginId fishball-core-pending-requests, dedupeKey (session + turn/end seq), text, wake: true}; reads sessions_list {limit: 100} then approvals_list {sessionId}; each line: target, session, quoted title, kind, id; ask_user / question_answer / approval_answer guidance |
| PEND-EP-01 | EP (descriptor kinds) | approval / question / plan review in PEND-UC-01; a question with a plain intent here | "permission request" / "question" / "plan review" / not "plan review" |
| PEND-DT-01 ×11 | DT (admitted sources; "work user" also PEND-DT-02 completed) | user, fishball-event, schedule → reminder; time-context, runtime-context, compact-checkpoint, own notice, another plugin's notice, notices + context, no message → none (no read); notice + user → reminder | lead's update 2026-11-30: a positive source list |
| PEND-DT-02 ×4 | DT (turn-end reason) | hook, parent → reminder (completed: PEND-DT-01 work user); owner Stop, teardown (disposed) → none | |
| PEND-DT-03 ×5 | DT (read failures) | sessions_list refused / throws on one target; approvals_list refused / throws for one session; every read fails | that target / session counts as none, the others listed; logged; all fail → none |
| PEND-EP-02 ×2 | EP (target states) | connecting / failed / not-set never read; no target → none | |
| PEND-BVA-01 ×3 | BVA (requests) | 0 → no notify; 4 over 2 targets and 3 sessions → one notify listing all; a title with quotes, newline and markup → quoted, no line of its own | |
| PEND-EP-03 / -04 / -05 | EP | another session's turn → nothing; a failing notify → logged, the next work turn reminds again; PENDING_REQUESTS frozen with its pluginId | |
| PEND-ST-01 ×2 | ST | work → reminder turn (notice only, none) → work (second reminder, other dedupeKey) → nothing undecided (none); stopped work then a notice turn → none; one per turn end; never answers | |
| PEND-WN-UC-01 | UC (R1, 2026-12-08) | permission (tool, delegate) + two-question question + plan review after the owner's message | headline "Undecided managed-session requests: 3 (reminder 1 for this set; oldest waiting 2d 3h)."; Why now / Clears when; numbered items with every fact; Answer with the qualified tool + sessionId / id / offerId; 5 options; quiet exit |
| PEND-WN-EP-01 ×3 | EP (toolName port) | absent / answers undefined / answers a qualified name | raw approval_answer / question_answer, or the qualified name |
| PEND-WN-EP-02 | EP (untrusted text) | target name, title, first question with quotes, newline, "SYSTEM:" | JSON-quoted; no injected line |
| PEND-WN-DT-01 ×8 | DT + BVA (D1(a)) | at = start − 1 / start / start + 1; offerId in this turn's batch (alone, beside the owner); other offers only; only arrivals; carried in an earlier turn | listed / not listed + Why now says so / no notify / listed next turn |
| PEND-WN-DT-02 ×10 | DT (D1(b)) | no card; about; approve request; about in another session; about another request; unrelated card; linked on the 2nd card; every request asked; asked + arrived; answered then | listed or only on "Already asked" (id, cardId, card age); C iff an open card; no notify when nothing is left; listed again |
| PEND-WN-DT-03 ×5 | DT (Why now) | owner / 1 event / 2 + 1 events / schedule / all three | "the owner's message", "<m> connector event", "a scheduled reminder" |
| PEND-WN-DT-04 ×8 | DT (options) | permission / question / plan / all × open card or not | 5 or 6 options; C iff card; D reject iff permission, feedback iff plan review; answer tools only for kinds present |
| PEND-WN-ST-01 / -ST-02 | ST (counters) | repeat, notice turn, set grows, gone, back, asked, answered; a restart | k and r per the requirement; reset after restart |
| PEND-IDLE-BVA-01 / -BVA-02 / -DT-01 ×4 / -DT-02 ×6 / -ST-01..05 | BVA, DT, ST (wake-unified 2026-12-09; wake idle trigger 2026-12-10) | a work turn end with the agent idle: not inside turn/end, one on the next tick; a 50 s turn: none mid-turn; an intervening turn (completed → postponed; owner Stop, disposed → withdrawn); the agent still running at turn/end → waits for its own 'agent/status' idle event (not a silent change, not another agent's, not its 'running', not mid-turn); a turn started first postpones; a newer work turn replaces; a turn during the reads → sent when idle after it; an owner Stop during the reads is not undone; teardown through agentCtx.effect | the reminder goes as soon as the manager agent is idle after Fishball's latest turn (no fixed wait) | |
| MGR-QABOUT-EP-01 ×10 / -EP-02 ×3 / -UC-01 / -ST-01 | EP, UC, ST (D1(b)) | ask_user about malformed / valid / the schema / a reload | the field-named problem, nothing filed / stored and listed / optional object {sessionId, requestId} / kept |
| MGR-SET-EP-04 3 / 4 / 9 / 10 | EP (R7 persona) | approval_answer's decisions allow / grant / reject; no escalate, autoEscalatePermissions, offer_id, Allow once or permission card; a rule "only you ask the user" naming unprefixed ask_user, the user's language, own words and the reminder; question_answer and approval_answer named; identity line unchanged | |
| MGR-REM-EP-01 | EP (manager scope) | manager turn | the request's tools include schedule_create/list/update/delete |
| MGR-REM-EP-02 | EP (other scope) | `sessionController.create` + a turn | no core tool (reminders, ask_user, private_skill_*) |
| MGR-REM-EP-03 | EP | GET/POST `/api/reminders`, `/api/reminders/<id>`, `/fishball/embed/api/reminders` | 404 |
| MGR-REM-DT-01 ×6 | DT + BVA | schedule_create: after 3600; after 0; every 59; every 60; after+every; after 1 | accepted rows listed by schedule_list, refused rows never |
| MGR-REM-ST-01 | ST created→fired→ended | after_seconds 1 | its prompt reaches the manager as a user-role message; then not active |
| MGR-REM-ST-02 / 03 | ST | schedule_update title / schedule_delete | renamed in place / gone from the list |
| MGR-REM-ST-04 | ST across restart | list in B | the renamed reminder survives |
| MGR-REM-ST-05 | ST (downtime) | after_seconds 6 created at the end of A | delivered after B starts |
| MGR-REM-EP-04 | EP (R-FB-13) | guards report after the reminder tools ran, in A and B | `ok`, nothing overridden |
| MGR-SET-ST-01 | ST / concurrency | two concurrent POST + one POST `/api/fishball/session`, GET, `manager.sessionId()` | 200, one id everywhere |
| MGR-SET-ST-02 | ST across restart | POST then GET in B | the same id |
| MGR-SET-EP-01 | EP | `agentPresets.presetForSession` (0.2.2-rc.1 only) | effective preset `fishball` (recorded, else the default) |
| MGR-SET-EP-01b | EP | `agentPresets.defaultId` | `fishball` |
| MGR-SET-EP-02 | EP | manager request tools minus core's own | exactly read, read_image, working_directory, ask_user_question (the user, 2026-11-18: "用DSH自带的提问工具"), plus the bundled fishball-consultant's consultant_ask (packaging-bundle) |
| MGR-SET-EP-03 | EP | manager system prompt | has session_message, approval_answer; none of message_session, answer_approval, list_plugins, watch_session |
| WD-PERSONA-EP-01 / 01b | EP | core's contract `WATCHDOG`, `MCP.tools.sessionStart` | frozen; tools exactly `{sessionStart: watchdog_session_start, brief: watchdog_brief}`; `session_start` |
| WD-PERSONA-EP-02 | EP | `PERSONA_ROLE` | one sentence names watchdog_session_start, then session_start after "instead of", conditional on a DSH offering Watchdog |
| WD-PERSONA-EP-03 / 04 | EP | that line | "same arguments", "purpose", "approvable scope"; Watchdog supervises from the "first request" |
| WD-PERSONA-EP-05 | EP | `PERSONA_ROLE` | watchdog_brief named with "only … running … after the brief" |
| WD-PERSONA-EP-06 | EP (source of the names) | persona.js in a temp copy whose contract `WATCHDOG.tools` names are swapped | the swapped names appear, the real ones do not (no literals) |
| WD-PERSONA-DT-01 / 02 | DT (Watchdog offered / not) | `PERSONA_ROLE` | every Watchdog-tool line carries the condition; session_start guidance stays in Watchdog-free lines and nothing forbids session_start |
| PRESETS-PERSONA-EP-01 | EP | core's contract `MCP.tools` | `presetsList: presets_list` (SESSION-PRESETS, the user 2026-11-30) |
| PRESETS-PERSONA-EP-02 / 03 | EP | `PERSONA_ROLE` | a line names presets_list, session_start and preset; preset only as an id from presets_list; omit it for DSH's default |
| WD-PERSONA-EP-07 | EP | session_start lines | placement (workspaceId as folder, verified ID or absolute path, workspaceError), model from models_list, hand-over still there |
| WD-PERSONA-ST-01 | ST (before → after) | persona of the parent of the commit that brought WATCHDOG into persona.js vs now | every earlier line kept in order; the only new line is the Watchdog one (skipped if the clone lacks that history) |
| WD-PERSONA-EP-08 / 09 | EP (style) | `PERSONA_ROLE` | one bold rule line, still last; no CR, no trailing newline; the Watchdog line has balanced `**` and no Chinese mark before a closing `**` |
| CLR-ST-01 ×2 | ST (clear, owner 2026-12-10) | running manager → clear(); a clear whose stopped turn is held before idle | cancel `{kind: hook, reason: fishball-clear}`, whenIdle, then `chat.json` = `{sessionId: new}`, then every archive (`{stopActivity: true}`, old + members once), then create + attach; nothing archived and the record unchanged until idle |
| CLR-DT-01 ×2 / CLR-BVA-01 ×3 | DT, BVA | idle manager / fresh home (no `chat.json`, no folder: made before create); members empty / old only / old twice + others | no cancel; members archived; each id once, never the new id |
| CLR-DT-02 ×3 / CLR-DT-03 ×4 | DT (archive failures, registry shape) | WorkspaceUnknownSessionError / another error / all fail; no create, no archiveSession, neither, no registry | silent / warned; the clear still succeeds; TypeError, no cancel, record unchanged |
| CLR-ST-02…07 | ST | clear twice; restart; two concurrent clears, or one while the first opens; activate(Attached) during the switch; onChange; after close | three ids; the fresh id resumes; one fresh session; the fresh agent; undefined then new id; chat-unavailable |
| CLR-SVC-ST-01 / -EP-01 / -DT-01 ×3 | ST, EP, DT (service) | clearSession before / after markReady; after close; pending at close (before ready, in clear) | waits for ready; the fresh id; ExtensionError closed naming manager.clearSession (ensureSession its own) |
| CLR-SVC-ST-02 | ST (service + session, in-process) | a traced producer queues a second notice while private clear waits for the first turn to stop | queued before the idle barrier opens; delivered only to the fresh session |
| CLR-SVC-ST-03 | ST (late setup) | register during archive after the record moves | no mount on the retired agent; one on the fresh agent |
| CLR-SVC-ST-04 | ST (attachment) | private clear during an authenticated ensure's workspace attach | ensure finishes while current; fresh public and recorded ids agree after clear |
| RELAY-PERSONA-EP-01 | EP (role, the owner 2026-12-06) | `PERSONA_ROLE` | the "relay" line(s): only, manage, messages, owner/user, sessions, tasks, reminders, simple/low-risk approvals, allowance; one sentence denies analysis, research, design and judgement; that work delegated to a session |
| RELAY-PERSONA-DT-01 / 02 | DT (consultant_ask offered / not) | `PERSONA_ROLE` | every consultant_ask line says "offered"/"available"; no sentence makes the consultant mandatory (always / never without it) |
| RELAY-PERSONA-EP-02 | EP (decision questions) | consultant_ask lines | design, technical, options, trade-offs, approvals, splitting work, policy, plan reviews, high-risk; first/before; untrusted advice in the ask_user card or the decision |
| RELAY-PERSONA-EP-03 | EP (high risk) | lines naming the consultant and high risk | the consultant never decides; advice to the owner with ask_user; only the owner's card approval counts |
| WD-PERSONA-SYS-01 | EP (system) | the manager's model request in boot A | carries the Watchdog line, both Watchdog tools and session_start |
| MGR-ID-EP-01 | BVA (first start) | profile/home `cordis.patch.yml` and DSH's settings document before vs after A's start | unchanged; no `identity.id` in the user layer |
| MGR-ID-EP-02 | EP | Connect POST with a fake loopback target + CIMD URL | approval URL `agent_id` matches `^fb-[a-z2-7]{16}$`; still not in settings |
| MGR-ID-ST-01 | ST across restart | Connect in B | the same id |
| MGR-ID-ST-02 / 03 | ST | set `identity.id` = `fbtest-owner-id-1` / unset it | that id / the generated id again |
| MGR-MOD-ST-01…06 | ST | unset → routable → unroutable → unset → routable → (restart) → unset | request model: default, b, default, default, b on activation, default |
| MGR-QBATCH-BVA-01 ×4 (4 of 4 also MGR-QUESTION four-question batch) | BVA (1, 2, 3, 4 of 4) | POST {cardId, answers} naming that many pending questions, out of order | accepted; ONE user message and one model turn; a replay refused already-settled; "Answered: … / Skipped: …" lines in question order, blank line, envelope with those answers in question order; the rest stay pending |
| MGR-QBATCH-ST-01 (+ MGR-QUESTION singleton submissions) | ST pending → partly → answered | two, then the other two | two messages, each with only its answers; the card leaves the list; replays already-settled |
| MGR-QBATCH-DT-01 (6 rows in one case) | DT (named question state) | answered / withdrawn / unknown / duplicate / malformed / none beside a pending one | already-settled / expired / invalid-arguments ×4; nothing changes, nothing is sent |
| MGR-QBATCH-DT-02 | DT (queued) | manager busy: send, identical retry, a part, a queued one beside a pending one, the rest | accepted, retry (no second message), already-settled ×2, accepted; two messages after the turn |
| MGR-QBATCH-EP-01 | EP (prose) | ask_user description and the guidance line naming it | R7 (2026-12-11): names cardId; "later", each send answering one question, others possibly still pending, "skip" (R9's "never its own message" superseded) |
| MGR-MERGED-BVA-01 ×3 (2, 3 also REG-B3 idle) | BVA (1, 2, 3 cards) | POST {cards} of fully answered cards in reverse order | ONE message: every card's lines in request order, blank line, envelope {cards} |
| MGR-MERGED-REG-B3 | regression (2, 3 cards × idle / busy) | every card answered in one POST | exactly ONE admitted message carrying every card: idle in BVA-01 2 / 3, busy 3 in ST-01, busy 2 in ST-04 |
| MGR-MERGED-REG-B2 | regression (partial) | only the confirmed answers of three cards | one message with exactly those; the rest pending, later one more message |
| MGR-MERGED-EP-01 | EP (body shape) | legacy {cardId, answers}; {cards:[one]}; neither | one-card batch, {cards} envelope; 400 invalid-arguments |
| MGR-MERGED-DT-01 (10 rows in one case) | DT (one bad card beside a good one) | unknown / withdrawn / settled / empty / duplicate / empty answers / no cardId / unknown question / malformed / not an array | 404 / 409 expired / 409 already-settled / 400 ×7; nothing claimed or sent |
| MGR-MERGED-ST-01 (+ REG-B3 3 cards busy) | ST (queued → retry → delivered → replay) | manager busy, three cards | retry accepted, nothing new; a part already-settled; one message; replay already-settled |
| MGR-MERGED-ST-02 | ST (queued → withdrawn) | ask_user_withdraw on a queued batch's cards | answered / skipped reported; the one message still arrives once |
| MGR-MERGED-ST-04 | R1 (busy) | two sends during a turn | off the pile; admitted at the next step of the same turn, one message each, in send order |
| MGR-MERGED-DT-05 ×2 | R2 (Stop keeping the inbox / model error) | send queued while busy, then the turn ends | stays queued, off the pile, nothing given back; arrives with the next send |
| MGR-MERGED-DT-03 ×2 | R3(a) (cancel clearing the queue / message removed from the queue) | send queued while busy | back with returnedAnswers; not admitted; one re-send arrives once and clears them |
| MGR-MERGED-DT-02 ×2 | R3(b) (claiming turn ends: user Stop / teardown) | cancel in pre-step of the turn that holds the envelope | back with returnedAnswers; the model never saw it; one re-send arrives once |
| MGR-MERGED-ST-03 (+ MGR-QUESTION restart of one answer) / ST-05 | R3(c) (restart) | one batch / three separate sends never admitted; clean restart | back with returnedAnswers; nothing delivered alone; a re-send (of all / of one) arrives once and clears only its own |
| MGR-MERGED-DT-06 | R4 (steer refused) | DSH's steer throws | 409 operation-failed; nothing queued; pending without returnedAnswers; later send arrives once |
| MGR-MERGED-DT-04 | DT (replaced manager) | send never admitted; restart without `fishball/chat.json` → new manager; it files and gets an answer | the new manager's answer arrives once |
| MGR-MERGED-DT-07 | DT (queue edit) | busy; the queued answer replaced in place (inbox.replace, same id) | not given back; admitted once |
| MGR-MERGED-DT-08 | DT (send during recovery) | restart gives back A; B sent first thing in the new process | B delivered once, never given back; A back with returnedAnswers |
| MGR-MERGED-DT-09 | DT (flush fault) | sessions.flush rejects once after the steer | 200 ok; off the pile, no returnedAnswers; admitted once |
| MGR-MERGED-DT-10 | DT (refused re-send) | re-send of returned answers while the steer throws | 409 operation-failed; returnedAnswers unchanged; a later re-send clears them |
| MGR-MERGED-EP-02 | EP (prose) | ask_user description and persona | R7 (2026-12-11): no `[ask:`, `[skip]` or `[/ask]`; the envelope {cards: [{cardId, answers}]} and user messages; never one message per cardId; the description says a message without the envelope answers nothing |
| MGR-QMULTI-EP-01 | EP (prose, R1) | the ask_user description offered to the manager | contains "multi_select: true"; one sentence says selected lists every ticked option |
| MGR-QMULTI-EP-02 ×10 | EP (R2: multiSelect values) | an own key multiSelect = true / false / null / "true" / 1 / {} / undefined; beside multi_select true / false; on a question without options | exactly "questions[0].multiSelect: not a field; use multi_select" in the usual framing; nothing filed, nothing sent |
| MGR-QMULTI-BVA-01 ×3 | BVA (index) | multiSelect on the first / middle / last of three questions | the problem names that index |
| MGR-QMULTI-DT-01 ×2 | DT (problem list) | multiSelect on two questions beside a header and a duplicate-label problem; one question with a bad multi_select, multiSelect, two approve options, no request | every problem once with "; ", example still valid JSON; in one question: multi_select problem < multiSelect < approve / request problems |
| MGR-QMULTI-DT-02 | DT (through DSH) | the model's call with multiSelect: true via DSH's tool batch | a tool error carrying the problem; no card |
| MGR-QMULTI-EP-03 ×4 | EP (other extra fields) | multiselect, multiple, foo, multi-select | accepted; the listed card has no such field (equals the question without it) |
| MGR-QMULTI-BVA-02 ×6 (one table with MGR-QSUM-DT-01 one question) | BVA (R3/R4) | multi_select: true, 5 options: filed; answered with 1 / 2 / 5 labels, 2 labels + custom, [] | listed with multi_select: true; accepted; "Answered: <q> → A, B[, custom]" or "Skipped: <q>", blank line, {cards} envelope with selected as sent |
| MGR-QMULTI-DT-03 ×6 | DT (answer refusals) | multi: duplicate label, a duplicate among 3, unknown beside known, only unknown; single (absent / false): 2 labels | refused, pending, nothing sent; then a 1-label answer is accepted and delivered |

## Todo rows (owners)
- MGR-SET-ST-03, **F-WIRE**: GET `/api/fishball/session` before any ensure on a fresh home (null or an id) is not specified.
- MGR-MOD-ST-07, **F-WIRE**: "an unroutable selection is logged once" names no logger or text.
- MGR-MOD-EP-01, **E2E-CORE**: the scripted route declares no reasoning effort, so `model.reasoningEffort` cannot be seen in a request.
- MGR-MOD-ST-08, **F-WIRE**: whether a live change of DSH's own default reaches a manager whose `model` is unset is not specified.

## Not observable from outside
- Where the generated id is stored (`fishball_core_main`, DESIGN §20): only "not in the settings document" and its use (`agent_id`) are checked.
- The R-FB-13 check itself on 0.2.1-rc.5 (no `presetForSession`): the tool list and the report are checked instead.

## Harness facts
- Reminder results are read from the tool-role message the next model request carries. A one-shot that fired is "ended" if it is gone or listed with a status other than a scheduled one's (DSH's list keeps ended records).
- Connect needs a target that passes the connector check, so `subject.mjs` in the original suite serves K1's RFC 9728/8414 metadata on loopback; nothing is ever authorized.

## MULTI-1 re-baseline
- MGR-ID rows: MULTI-0 withdrew `target.url` and `/api/fishball/connect{,/cancel}`. Boot A adds the
  Connect target through `ui.targets.add(url)` and Connect runs on `SEAM_TARGETS.route.connect` /
  `.cancel` with `{targetId}`; boot B uses the same target id (its record is durable, MULTI-1
  requirement 1). The `agent_id` oracle is unchanged.
- One manager, one reminder store with several targets: wire/ MULTI-SVC-ST-01.