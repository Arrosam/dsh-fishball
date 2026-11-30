# DSH queue probe: a user-role message delivered with steer / followup

Probe run on 2026-11-30 against the installed **DSH 0.2.2-rc.3** (the harness default), through `node scripts/test.mjs fishball-core --file=zz-queue-probe`. All 13 rows (cases 1–7) ran with exit 0. They are observations, not assertions.

- Scratch test: `dsh-fishball/packages/core/tests/zz-queue-probe.test.mjs` (observations only; removed before the commit, not a product test).
- Host: `openHost` from [ptc-host.mjs](../../dsh-fishball/packages/core/tests/manager/ptc-host.mjs), the same host the question-card rows use. It runs the real `dsh-session`, `dsh-agent`, `dsh-agent-loop`, JSONL persistence and `dsh-session-checkpoint-policy`, with a throwaway home per row.
- The agent is an **ordinary** session (`ctx.agents.create`), and Fishball is **not mounted**. Only DSH acts on the inbox; core's held-reply handover is not in play.
- The only fake is the model adapter. It records each conversation request (title/aux calls are skipped) and can hold one until released or aborted, then reply `stop` or finish `{kind:'error', failure:{code:'fbtest-probe-failure'}}`.
- Every message is `createUserMessage({source:{kind:'user'}})`. A is the steer that starts the turn, B is the message under test, and C is the later message.
- Stop is `agent.cancel({kind:'user'}, {keepInbox:true})`, which is the call DSH's Stop button makes (S34 Q2).
- Logged: the live `agent/status`, `agent/inbox/inserted|claimed|discarded` events, every `session/event` (DSH's runtime-context `user/message`, `request/context` and `assistant/attempt` are omitted from the tables), the model requests (with the user-source messages each one saw) and inbox snapshots (`INBOX …` rows).

## Answers

| Q | Answer |
|---|---|
| 1 idle steer | A turn starts at once, and A is claimed and admitted **once**. |
| 2 running steer | B goes to **`inbox.nextStep`** and is admitted **inside the same turn** at its next step boundary (turn 1, step 2, which DSH runs even though step 1 finished with `stop`). |
| 3 steer, then Stop before the next step | **(b) left parked in `inbox.nextStep`**. It is not admitted and not discarded (no `agent/inbox/discarded`, no `canceled` splice), and **no new turn** starts. The agent stays idle until the next wake. A later steer C *or* followup C starts one turn that claims B and C and admits both **in one step, B first**. |
| 4 steer, then provider error | Same as Stop: B stays parked in nextStep, with no turn and no discard. The next wake admits B, then C, in one step. |
| 5 followup (comparison) | B goes to **`inbox.nextTurn`**. A completed turn 1 is followed **automatically** by turn 2 for B. After Stop or error, B stays parked in nextTurn with no turn. The next steer C wakes a turn that claims next-step before next-turn, so the order is **C, then B**, in one step. |
| 6 restart | The parked message does **not** survive a clean host shutdown. DSH discards it during disposal: a durable splice `outcome:"canceled"` and a live `agent/inbox/discarded`, whether it was parked by Stop (6a) or still pending mid-turn (6b, turn ends `aborted:disposed`). After `agents.resume` the inbox is empty and nothing wakes. A later steer C runs without B, so **B is never admitted**. |

Contrast (3c): `cancel({kind:'user'})` **without** `keepInbox` discards B at once (`canceled` splice + `agent/inbox/discarded`).

Consequences for Fishball (my reading, not decided):
- After Stop or a model error, a steered user message (for example a question-card answer or a connector `session_message`) is not lost and is not discarded. It is silently parked, and the user sees no new turn until something else wakes the session. Then it rides along in that wake's first step, merged with the waking message.
- Across a clean restart, a parked or pending inbox message is discarded by DSH. Anything that must survive a restart needs its own durable record, as core's held replies have (MGR-MERGED ST-03).
- The discard at shutdown is reported with the same `agent/inbox/discarded` event a user removal uses. The handover code in [handover.js](../../dsh-fishball/packages/core/src/events/handover.js) treats every such event as `userStopped` unless core removed the message itself. Teardown is a second source of that event.

## Event logs per case

### 1. Idle agent: steer A

Probe name `case1-idle-steer`.

| # | event | data |
|---|---|---|
| 1 | agent/created | source=startup |
| 2 | INBOX idle before | status=idle, nextStep=[], nextTurn=[] |
| 3 | ACT steer A |  |
| 4 | session agent/inbox/spliced | target=next-step, start=0, inserted=["A"] |
| 5 | agent/inbox/inserted | message=A |
| 6 | agent/status | status=running |
| 7 | session turn/start | turn=1 |
| 8 | session agent/inbox/spliced | target=next-step, start=0, removedCount=1, inserted=[] |
| 9 | agent/inbox/claimed | message=A, turn=1 |
| 10 | session step/start | turn=1, step=1 |
| 11 | session user/message | message=A, source=user |
| 12 | model request | index=0, how=reply, userMessagesSeen=["A"] |
| 13 | session step/end | turn=1, step=1 |
| 14 | session turn/end | turn=1, reason=completed |
| 15 | agent/status | status=idle |
| 16 | INBOX final | status=idle, nextStep=[], nextTurn=[] |

| final inbox | user messages admitted (in order) | B admitted? |
|---|---|---|
| status idle, nextStep [], nextTurn [] | A | n/a (A admitted once) |

**Verdict:** A admitted once (one `user/message` A, turn 1, one model request).

### 2. Running turn (model request held): steer B, then release

Probe name `case2-running-steer`.

| # | event | data |
|---|---|---|
| 1 | agent/created | source=startup |
| 2 | ACT steer A |  |
| 3 | session agent/inbox/spliced | target=next-step, start=0, inserted=["A"] |
| 4 | agent/inbox/inserted | message=A |
| 5 | agent/status | status=running |
| 6 | session turn/start | turn=1 |
| 7 | session agent/inbox/spliced | target=next-step, start=0, removedCount=1, inserted=[] |
| 8 | agent/inbox/claimed | message=A, turn=1 |
| 9 | session step/start | turn=1, step=1 |
| 10 | session user/message | message=A, source=user |
| 11 | model request | index=0, how=hold, userMessagesSeen=["A"] |
| 12 | INBOX while A is held, before B | status=running, nextStep=[], nextTurn=[] |
| 13 | ACT steer B |  |
| 14 | session agent/inbox/spliced | target=next-step, start=0, inserted=["B"] |
| 15 | agent/inbox/inserted | message=B |
| 16 | INBOX after B delivered while running | status=running, nextStep=["B"], nextTurn=[] |
| 17 | ACT release held model request |  |
| 18 | session step/end | turn=1, step=1 |
| 19 | session agent/inbox/spliced | target=next-step, start=0, removedCount=1, inserted=[] |
| 20 | agent/inbox/claimed | message=B, turn=1 |
| 21 | session step/start | turn=1, step=2 |
| 22 | session user/message | message=B, source=user |
| 23 | model request | index=1, how=reply, userMessagesSeen=["A","B"] |
| 24 | session step/end | turn=1, step=2 |
| 25 | session turn/end | turn=1, reason=completed |
| 26 | agent/status | status=idle |
| 27 | INBOX final | status=idle, nextStep=[], nextTurn=[] |

| final inbox | user messages admitted (in order) | B admitted? |
|---|---|---|
| status idle, nextStep [], nextTurn [] | A, B | yes |

**Verdict:** B is admitted in the **same turn** (turn 1, step 2). It waits in `inbox.nextStep` meanwhile.

### 5. Same as 2, but followup B

Probe name `case5-running-followup`.

| # | event | data |
|---|---|---|
| 1 | agent/created | source=startup |
| 2 | ACT steer A |  |
| 3 | session agent/inbox/spliced | target=next-step, start=0, inserted=["A"] |
| 4 | agent/inbox/inserted | message=A |
| 5 | agent/status | status=running |
| 6 | session turn/start | turn=1 |
| 7 | session agent/inbox/spliced | target=next-step, start=0, removedCount=1, inserted=[] |
| 8 | agent/inbox/claimed | message=A, turn=1 |
| 9 | session step/start | turn=1, step=1 |
| 10 | session user/message | message=A, source=user |
| 11 | model request | index=0, how=hold, userMessagesSeen=["A"] |
| 12 | INBOX while A is held, before B | status=running, nextStep=[], nextTurn=[] |
| 13 | ACT followup B |  |
| 14 | session agent/inbox/spliced | target=next-turn, start=0, inserted=["B"] |
| 15 | agent/inbox/inserted | message=B |
| 16 | INBOX after B delivered while running | status=running, nextStep=[], nextTurn=["B"] |
| 17 | ACT release held model request |  |
| 18 | session step/end | turn=1, step=1 |
| 19 | session turn/end | turn=1, reason=completed |
| 20 | session turn/start | turn=2 |
| 21 | session agent/inbox/spliced | target=next-turn, start=0, removedCount=1, inserted=[] |
| 22 | agent/inbox/claimed | message=B, turn=2 |
| 23 | session step/start | turn=2, step=1 |
| 24 | session user/message | message=B, source=user |
| 25 | model request | index=1, how=reply, userMessagesSeen=["A","B"] |
| 26 | session step/end | turn=2, step=1 |
| 27 | session turn/end | turn=2, reason=completed |
| 28 | agent/status | status=idle |
| 29 | INBOX final | status=idle, nextStep=[], nextTurn=[] |

| final inbox | user messages admitted (in order) | B admitted? |
|---|---|---|
| status idle, nextStep [], nextTurn [] | A, B | yes |

**Verdict:** B waits in `inbox.nextTurn` and is admitted in a **new turn** (turn 2) right after turn 1 completes, with no further input.

### 3. Running turn: steer B, then Stop (`cancel({kind:"user"},{keepInbox:true})`) before the next step; later steer C

Probe name `case3-stop-steer`.

| # | event | data |
|---|---|---|
| 1 | agent/created | source=startup |
| 2 | ACT steer A |  |
| 3 | session agent/inbox/spliced | target=next-step, start=0, inserted=["A"] |
| 4 | agent/inbox/inserted | message=A |
| 5 | agent/status | status=running |
| 6 | session turn/start | turn=1 |
| 7 | session agent/inbox/spliced | target=next-step, start=0, removedCount=1, inserted=[] |
| 8 | agent/inbox/claimed | message=A, turn=1 |
| 9 | session step/start | turn=1, step=1 |
| 10 | session user/message | message=A, source=user |
| 11 | model request | index=0, how=hold, userMessagesSeen=["A"] |
| 12 | INBOX while A is held, before B | status=running, nextStep=[], nextTurn=[] |
| 13 | ACT steer B |  |
| 14 | session agent/inbox/spliced | target=next-step, start=0, inserted=["B"] |
| 15 | agent/inbox/inserted | message=B |
| 16 | INBOX after B delivered while running | status=running, nextStep=["B"], nextTurn=[] |
| 17 | ACT Stop: cancel({kind:user},{keepInbox:true}) |  |
| 18 | model request aborted | index=0 |
| 19 | session step/end | turn=1, step=1 |
| 20 | session turn/end | turn=1, reason=aborted:user |
| 21 | agent/status | status=idle |
| 22 | INBOX after Stop, quiet | status=idle, nextStep=["B"], nextTurn=[] |
| 23 | ACT steer C |  |
| 24 | session agent/inbox/spliced | target=next-step, start=1, inserted=["C"] |
| 25 | agent/inbox/inserted | message=C |
| 26 | agent/status | status=running |
| 27 | session turn/start | turn=2 |
| 28 | session agent/inbox/spliced | target=next-step, start=0, removedCount=2, inserted=[] |
| 29 | agent/inbox/claimed | message=B, turn=2 |
| 30 | agent/inbox/claimed | message=C, turn=2 |
| 31 | session step/start | turn=2, step=1 |
| 32 | session user/message | message=B, source=user |
| 33 | session user/message | message=C, source=user |
| 34 | model request | index=1, how=reply, userMessagesSeen=["A","B","C"] |
| 35 | session step/end | turn=2, step=1 |
| 36 | session turn/end | turn=2, reason=completed |
| 37 | agent/status | status=idle |
| 38 | INBOX final | status=idle, nextStep=[], nextTurn=[] |

| final inbox | user messages admitted (in order) | B admitted? |
|---|---|---|
| status idle, nextStep [], nextTurn [] | A, B, C | yes |

**Verdict:** **(b) parked.** B is not admitted and not discarded. It stays in `inbox.nextStep` and no turn starts. The next steer C wakes the agent: one turn 2 claims B then C and admits both in one step (order B, C).

### 3b. As 3, but the later message is followup C

Probe name `case3b-stop-steer-then-followup`.

| # | event | data |
|---|---|---|
| 1 | agent/created | source=startup |
| 2 | ACT steer A |  |
| 3 | session agent/inbox/spliced | target=next-step, start=0, inserted=["A"] |
| 4 | agent/inbox/inserted | message=A |
| 5 | agent/status | status=running |
| 6 | session turn/start | turn=1 |
| 7 | session agent/inbox/spliced | target=next-step, start=0, removedCount=1, inserted=[] |
| 8 | agent/inbox/claimed | message=A, turn=1 |
| 9 | session step/start | turn=1, step=1 |
| 10 | session user/message | message=A, source=user |
| 11 | model request | index=0, how=hold, userMessagesSeen=["A"] |
| 12 | INBOX while A is held, before B | status=running, nextStep=[], nextTurn=[] |
| 13 | ACT steer B |  |
| 14 | session agent/inbox/spliced | target=next-step, start=0, inserted=["B"] |
| 15 | agent/inbox/inserted | message=B |
| 16 | INBOX after B delivered while running | status=running, nextStep=["B"], nextTurn=[] |
| 17 | ACT Stop: cancel({kind:user},{keepInbox:true}) |  |
| 18 | model request aborted | index=0 |
| 19 | session step/end | turn=1, step=1 |
| 20 | session turn/end | turn=1, reason=aborted:user |
| 21 | agent/status | status=idle |
| 22 | INBOX after Stop, quiet | status=idle, nextStep=["B"], nextTurn=[] |
| 23 | ACT followup C |  |
| 24 | session agent/inbox/spliced | target=next-turn, start=0, inserted=["C"] |
| 25 | agent/inbox/inserted | message=C |
| 26 | agent/status | status=running |
| 27 | session turn/start | turn=2 |
| 28 | session agent/inbox/spliced | target=next-step, start=0, removedCount=1, inserted=[] |
| 29 | session agent/inbox/spliced | target=next-turn, start=0, removedCount=1, inserted=[] |
| 30 | agent/inbox/claimed | message=B, turn=2 |
| 31 | agent/inbox/claimed | message=C, turn=2 |
| 32 | session step/start | turn=2, step=1 |
| 33 | session user/message | message=B, source=user |
| 34 | session user/message | message=C, source=user |
| 35 | model request | index=1, how=reply, userMessagesSeen=["A","B","C"] |
| 36 | session step/end | turn=2, step=1 |
| 37 | session turn/end | turn=2, reason=completed |
| 38 | agent/status | status=idle |
| 39 | INBOX final | status=idle, nextStep=[], nextTurn=[] |

| final inbox | user messages admitted (in order) | B admitted? |
|---|---|---|
| status idle, nextStep [], nextTurn [] | A, B, C | yes |

**Verdict:** Same as 3: B parked in nextStep. The followup C wakes turn 2, which admits **B then C in one step**, so the parked steer joins C's turn.

### 5b. As 3, but B was followup

Probe name `case5b-stop-followup`.

| # | event | data |
|---|---|---|
| 1 | agent/created | source=startup |
| 2 | ACT steer A |  |
| 3 | session agent/inbox/spliced | target=next-step, start=0, inserted=["A"] |
| 4 | agent/inbox/inserted | message=A |
| 5 | agent/status | status=running |
| 6 | session turn/start | turn=1 |
| 7 | session agent/inbox/spliced | target=next-step, start=0, removedCount=1, inserted=[] |
| 8 | agent/inbox/claimed | message=A, turn=1 |
| 9 | session step/start | turn=1, step=1 |
| 10 | session user/message | message=A, source=user |
| 11 | model request | index=0, how=hold, userMessagesSeen=["A"] |
| 12 | INBOX while A is held, before B | status=running, nextStep=[], nextTurn=[] |
| 13 | ACT followup B |  |
| 14 | session agent/inbox/spliced | target=next-turn, start=0, inserted=["B"] |
| 15 | agent/inbox/inserted | message=B |
| 16 | INBOX after B delivered while running | status=running, nextStep=[], nextTurn=["B"] |
| 17 | ACT Stop: cancel({kind:user},{keepInbox:true}) |  |
| 18 | model request aborted | index=0 |
| 19 | session step/end | turn=1, step=1 |
| 20 | session turn/end | turn=1, reason=aborted:user |
| 21 | agent/status | status=idle |
| 22 | INBOX after Stop, quiet | status=idle, nextStep=[], nextTurn=["B"] |
| 23 | ACT steer C |  |
| 24 | session agent/inbox/spliced | target=next-step, start=0, inserted=["C"] |
| 25 | agent/inbox/inserted | message=C |
| 26 | agent/status | status=running |
| 27 | session turn/start | turn=2 |
| 28 | session agent/inbox/spliced | target=next-step, start=0, removedCount=1, inserted=[] |
| 29 | session agent/inbox/spliced | target=next-turn, start=0, removedCount=1, inserted=[] |
| 30 | agent/inbox/claimed | message=C, turn=2 |
| 31 | agent/inbox/claimed | message=B, turn=2 |
| 32 | session step/start | turn=2, step=1 |
| 33 | session user/message | message=C, source=user |
| 34 | session user/message | message=B, source=user |
| 35 | model request | index=1, how=reply, userMessagesSeen=["A","C","B"] |
| 36 | session step/end | turn=2, step=1 |
| 37 | session turn/end | turn=2, reason=completed |
| 38 | agent/status | status=idle |
| 39 | INBOX final | status=idle, nextStep=[], nextTurn=[] |

| final inbox | user messages admitted (in order) | B admitted? |
|---|---|---|
| status idle, nextStep [], nextTurn [] | A, C, B | yes |

**Verdict:** B parked in `inbox.nextTurn`, with no turn. Steer C wakes turn 2, which admits **C then B** (next-step is claimed before next-turn) in one step.

### 3c. Contrast: cancel({kind:"user"}) WITHOUT keepInbox

Probe name `case3c-cancel-without-keepInbox`.

| # | event | data |
|---|---|---|
| 1 | agent/created | source=startup |
| 2 | ACT steer A |  |
| 3 | session agent/inbox/spliced | target=next-step, start=0, inserted=["A"] |
| 4 | agent/inbox/inserted | message=A |
| 5 | agent/status | status=running |
| 6 | session turn/start | turn=1 |
| 7 | session agent/inbox/spliced | target=next-step, start=0, removedCount=1, inserted=[] |
| 8 | agent/inbox/claimed | message=A, turn=1 |
| 9 | session step/start | turn=1, step=1 |
| 10 | session user/message | message=A, source=user |
| 11 | model request | index=0, how=hold, userMessagesSeen=["A"] |
| 12 | INBOX while A is held, before B | status=running, nextStep=[], nextTurn=[] |
| 13 | ACT steer B |  |
| 14 | session agent/inbox/spliced | target=next-step, start=0, inserted=["B"] |
| 15 | agent/inbox/inserted | message=B |
| 16 | INBOX after B delivered while running | status=running, nextStep=["B"], nextTurn=[] |
| 17 | ACT cancel({kind:user}) without keepInbox |  |
| 18 | session agent/inbox/spliced | target=next-step, start=0, removedCount=1, inserted=[], outcome=canceled |
| 19 | agent/inbox/discarded | message=B |
| 20 | model request aborted | index=0 |
| 21 | session step/end | turn=1, step=1 |
| 22 | session turn/end | turn=1, reason=aborted:user |
| 23 | agent/status | status=idle |
| 24 | INBOX final | status=idle, nextStep=[], nextTurn=[] |

| final inbox | user messages admitted (in order) | B admitted? |
|---|---|---|
| status idle, nextStep [], nextTurn [] | A | **no** |

**Verdict:** **(c) discarded.** A splice with `outcome: canceled` and `agent/inbox/discarded` B. Inbox empty.

### 4. Running turn: steer B, then the held request ends with a provider error

Probe name `case4-error-steer`.

| # | event | data |
|---|---|---|
| 1 | agent/created | source=startup |
| 2 | ACT steer A |  |
| 3 | session agent/inbox/spliced | target=next-step, start=0, inserted=["A"] |
| 4 | agent/inbox/inserted | message=A |
| 5 | agent/status | status=running |
| 6 | session turn/start | turn=1 |
| 7 | session agent/inbox/spliced | target=next-step, start=0, removedCount=1, inserted=[] |
| 8 | agent/inbox/claimed | message=A, turn=1 |
| 9 | session step/start | turn=1, step=1 |
| 10 | session user/message | message=A, source=user |
| 11 | model request | index=0, how=hold-then-error, userMessagesSeen=["A"] |
| 12 | INBOX while A is held, before B | status=running, nextStep=[], nextTurn=[] |
| 13 | ACT steer B |  |
| 14 | session agent/inbox/spliced | target=next-step, start=0, inserted=["B"] |
| 15 | agent/inbox/inserted | message=B |
| 16 | INBOX after B delivered while running | status=running, nextStep=["B"], nextTurn=[] |
| 17 | ACT release held request as a provider error |  |
| 18 | model request ends with provider error | index=0 |
| 19 | session step/end | turn=1, step=1 |
| 20 | session turn/end | turn=1, reason=error:fbtest-probe-failure, error=probe provider failure |
| 21 | agent/status | status=idle |
| 22 | INBOX after error, quiet | status=idle, nextStep=["B"], nextTurn=[] |
| 23 | ACT steer C |  |
| 24 | session agent/inbox/spliced | target=next-step, start=1, inserted=["C"] |
| 25 | agent/inbox/inserted | message=C |
| 26 | agent/status | status=running |
| 27 | session turn/start | turn=2 |
| 28 | session agent/inbox/spliced | target=next-step, start=0, removedCount=2, inserted=[] |
| 29 | agent/inbox/claimed | message=B, turn=2 |
| 30 | agent/inbox/claimed | message=C, turn=2 |
| 31 | session step/start | turn=2, step=1 |
| 32 | session user/message | message=B, source=user |
| 33 | session user/message | message=C, source=user |
| 34 | model request | index=1, how=reply, userMessagesSeen=["A","B","C"] |
| 35 | session step/end | turn=2, step=1 |
| 36 | session turn/end | turn=2, reason=completed |
| 37 | agent/status | status=idle |
| 38 | INBOX final | status=idle, nextStep=[], nextTurn=[] |

| final inbox | user messages admitted (in order) | B admitted? |
|---|---|---|
| status idle, nextStep [], nextTurn [] | A, B, C | yes |

**Verdict:** Same as Stop: turn 1 ends `error`. B stays **parked in nextStep**, with no new turn and no discard. Steer C then admits B, C in turn 2.

### 4b. As 4, with followup B

Probe name `case4b-error-followup`.

| # | event | data |
|---|---|---|
| 1 | agent/created | source=startup |
| 2 | ACT steer A |  |
| 3 | session agent/inbox/spliced | target=next-step, start=0, inserted=["A"] |
| 4 | agent/inbox/inserted | message=A |
| 5 | agent/status | status=running |
| 6 | session turn/start | turn=1 |
| 7 | session agent/inbox/spliced | target=next-step, start=0, removedCount=1, inserted=[] |
| 8 | agent/inbox/claimed | message=A, turn=1 |
| 9 | session step/start | turn=1, step=1 |
| 10 | session user/message | message=A, source=user |
| 11 | model request | index=0, how=hold-then-error, userMessagesSeen=["A"] |
| 12 | INBOX while A is held, before B | status=running, nextStep=[], nextTurn=[] |
| 13 | ACT followup B |  |
| 14 | session agent/inbox/spliced | target=next-turn, start=0, inserted=["B"] |
| 15 | agent/inbox/inserted | message=B |
| 16 | INBOX after B delivered while running | status=running, nextStep=[], nextTurn=["B"] |
| 17 | ACT release held request as a provider error |  |
| 18 | model request ends with provider error | index=0 |
| 19 | session step/end | turn=1, step=1 |
| 20 | session turn/end | turn=1, reason=error:fbtest-probe-failure, error=probe provider failure |
| 21 | agent/status | status=idle |
| 22 | INBOX after error, quiet | status=idle, nextStep=[], nextTurn=["B"] |
| 23 | ACT steer C |  |
| 24 | session agent/inbox/spliced | target=next-step, start=0, inserted=["C"] |
| 25 | agent/inbox/inserted | message=C |
| 26 | agent/status | status=running |
| 27 | session turn/start | turn=2 |
| 28 | session agent/inbox/spliced | target=next-step, start=0, removedCount=1, inserted=[] |
| 29 | session agent/inbox/spliced | target=next-turn, start=0, removedCount=1, inserted=[] |
| 30 | agent/inbox/claimed | message=C, turn=2 |
| 31 | agent/inbox/claimed | message=B, turn=2 |
| 32 | session step/start | turn=2, step=1 |
| 33 | session user/message | message=C, source=user |
| 34 | session user/message | message=B, source=user |
| 35 | model request | index=1, how=reply, userMessagesSeen=["A","C","B"] |
| 36 | session step/end | turn=2, step=1 |
| 37 | session turn/end | turn=2, reason=completed |
| 38 | agent/status | status=idle |
| 39 | INBOX final | status=idle, nextStep=[], nextTurn=[] |

| final inbox | user messages admitted (in order) | B admitted? |
|---|---|---|
| status idle, nextStep [], nextTurn [] | A, C, B | yes |

**Verdict:** B parked in nextTurn after the error turn, with no automatic turn. Steer C admits C, B in turn 2.

### 6a. Restart: B parked by Stop (nextStep), clean host shutdown, reopen, `agents.resume`

Probe name `case6a-restart-after-stop`.

| # | event | data |
|---|---|---|
| 1 | agent/created | source=startup |
| 2 | ACT steer A |  |
| 3 | session agent/inbox/spliced | target=next-step, start=0, inserted=["A"] |
| 4 | agent/inbox/inserted | message=A |
| 5 | agent/status | status=running |
| 6 | session turn/start | turn=1 |
| 7 | session agent/inbox/spliced | target=next-step, start=0, removedCount=1, inserted=[] |
| 8 | agent/inbox/claimed | message=A, turn=1 |
| 9 | session step/start | turn=1, step=1 |
| 10 | session user/message | message=A, source=user |
| 11 | model request | index=0, how=hold, userMessagesSeen=["A"] |
| 12 | INBOX while A is held, before B | status=running, nextStep=[], nextTurn=[] |
| 13 | ACT steer B |  |
| 14 | session agent/inbox/spliced | target=next-step, start=0, inserted=["B"] |
| 15 | agent/inbox/inserted | message=B |
| 16 | INBOX after B delivered while running | status=running, nextStep=["B"], nextTurn=[] |
| 17 | ACT Stop: cancel({kind:user},{keepInbox:true}) |  |
| 18 | model request aborted | index=0 |
| 19 | session step/end | turn=1, step=1 |
| 20 | session turn/end | turn=1, reason=aborted:user |
| 21 | agent/status | status=idle |
| 22 | INBOX after Stop, before shutdown | status=idle, nextStep=["B"], nextTurn=[] |
| 23 | ACT clean host shutdown |  |
| 24 | session agent/inbox/spliced | target=next-step, start=0, removedCount=1, inserted=[], outcome=canceled |
| 25 | agent/inbox/discarded | message=B |
| 26 | ACT reopen host; agents.resume |  |
| 27 | agent/created | source=resume |
| 28 | INBOX right after resume | status=idle, nextStep=[], nextTurn=[] |
| 29 | INBOX after resume, quiet (no new input) | status=idle, nextStep=[], nextTurn=[] |
| 30 | ACT steer C |  |
| 31 | session agent/inbox/spliced | target=next-step, start=0, inserted=["C"] |
| 32 | agent/inbox/inserted | message=C |
| 33 | agent/status | status=running |
| 34 | session turn/start | turn=2 |
| 35 | session agent/inbox/spliced | target=next-step, start=0, removedCount=1, inserted=[] |
| 36 | agent/inbox/claimed | message=C, turn=2 |
| 37 | session step/start | turn=2, step=1 |
| 38 | session user/message | message=C, source=user |
| 39 | model request | index=1, how=reply, userMessagesSeen=["A","C"] |
| 40 | session step/end | turn=2, step=1 |
| 41 | session turn/end | turn=2, reason=completed |
| 42 | agent/status | status=idle |
| 43 | INBOX final | status=idle, nextStep=[], nextTurn=[] |

| final inbox | user messages admitted (in order) | B admitted? |
|---|---|---|
| status idle, nextStep [], nextTurn [] | A, C | **no** |

**Verdict:** At shutdown DSH discards B: a splice with `outcome: canceled` and `agent/inbox/discarded` B. After resume the inbox is empty and nothing wakes. Steer C runs turn 2 with A and C only, so **B is lost**.

### 6b. Restart mid-turn: B in nextStep while A held, clean shutdown (no Stop)

Probe name `case6b-restart-mid-turn`.

| # | event | data |
|---|---|---|
| 1 | agent/created | source=startup |
| 2 | ACT steer A |  |
| 3 | session agent/inbox/spliced | target=next-step, start=0, inserted=["A"] |
| 4 | agent/inbox/inserted | message=A |
| 5 | agent/status | status=running |
| 6 | session turn/start | turn=1 |
| 7 | session agent/inbox/spliced | target=next-step, start=0, removedCount=1, inserted=[] |
| 8 | agent/inbox/claimed | message=A, turn=1 |
| 9 | session step/start | turn=1, step=1 |
| 10 | session user/message | message=A, source=user |
| 11 | model request | index=0, how=hold, userMessagesSeen=["A"] |
| 12 | INBOX while A is held, before B | status=running, nextStep=[], nextTurn=[] |
| 13 | ACT steer B |  |
| 14 | session agent/inbox/spliced | target=next-step, start=0, inserted=["B"] |
| 15 | agent/inbox/inserted | message=B |
| 16 | INBOX after B delivered while running | status=running, nextStep=["B"], nextTurn=[] |
| 17 | ACT clean host shutdown |  |
| 18 | session agent/inbox/spliced | target=next-step, start=0, removedCount=1, inserted=[], outcome=canceled |
| 19 | agent/inbox/discarded | message=B |
| 20 | model request aborted | index=0 |
| 21 | session step/end | turn=1, step=1 |
| 22 | session turn/end | turn=1, reason=aborted:disposed |
| 23 | agent/status | status=idle |
| 24 | ACT reopen host; agents.resume |  |
| 25 | agent/created | source=resume |
| 26 | INBOX right after resume | status=idle, nextStep=[], nextTurn=[] |
| 27 | INBOX after resume, quiet (no new input) | status=idle, nextStep=[], nextTurn=[] |
| 28 | ACT steer C |  |
| 29 | session agent/inbox/spliced | target=next-step, start=0, inserted=["C"] |
| 30 | agent/inbox/inserted | message=C |
| 31 | agent/status | status=running |
| 32 | session turn/start | turn=2 |
| 33 | session agent/inbox/spliced | target=next-step, start=0, removedCount=1, inserted=[] |
| 34 | agent/inbox/claimed | message=C, turn=2 |
| 35 | session step/start | turn=2, step=1 |
| 36 | session user/message | message=C, source=user |
| 37 | model request | index=1, how=reply, userMessagesSeen=["A","C"] |
| 38 | session step/end | turn=2, step=1 |
| 39 | session turn/end | turn=2, reason=completed |
| 40 | agent/status | status=idle |
| 41 | INBOX final | status=idle, nextStep=[], nextTurn=[] |

| final inbox | user messages admitted (in order) | B admitted? |
|---|---|---|
| status idle, nextStep [], nextTurn [] | A, C | **no** |

**Verdict:** At shutdown B is discarded (`canceled` splice + `agent/inbox/discarded`), and turn 1 ends `aborted:disposed`. After resume: empty inbox, no wake. B is never admitted.


## Case 7: steer while a tool call blocks (added 2026-11-30 at the lead's request)

Setup: the same scratch file and runner as above (13 rows, all run, exit 0).
- The fake model's first request answers with a call to DSH's **own `ask_user_question`** in its default blocking form (the one `openHost` mounts through `dsh-tool-ask-user`). The call carries one question and no `wait`.
- A prepended host-level `user-questions/request` listener stands in for the user's answer card. It claims the request and returns `{answers:[{id:'q1',selected:['Yes']}]}` only when the case releases it, and it rejects if the request signal aborts.
- I did not use `ctx.userQuestions.answer`. In this form the request has no `wait.callId` (row 13 of the case 7 table), and S36 notes that `answer` handles *continued* (timed) questions. The blocking tool returns whatever the answerer waterfall returns, which is how an in-window client answer settles it.

| Q | Answer |
|---|---|
| Does a model request see B before the tool returns? | **No.** Model request 0 ran before B, and no other request runs while the tool is pending. B sits in **`inbox.nextStep`** for the whole wait, including a 1 s quiet pause. |
| When the tool returns, does B enter the very next model request (same turn)? | **Yes.** `tool/result` (the answer) → `step/end` 1 → B claimed in **turn 1** → `step/start` 2 → `user/message` B → model request 1 sees `[A, B]` together with the tool result. One turn, which ends `completed`. |
| 7b: Stop (`cancel({kind:'user'},{keepInbox:true})`) while the tool is pending: where does B end up? | The question's request signal aborts. The tool result is `Error: ask_user_question was aborted before the user answered`, and turn 1 ends `aborted:user`. **B stays parked in `inbox.nextStep`**: no discard, no new turn, agent idle. A later steer C starts turn 2, which admits **B then C in one step**. This matches case 3. |

### 7. Blocking ask_user_question pending, steer B, then the user answers

Probe name `case7-steer-during-blocking-tool`.

| # | event | data |
|---|---|---|
| 1 | agent/created | source=startup |
| 2 | ACT steer A |  |
| 3 | session agent/inbox/spliced | target=next-step, start=0, inserted=["A"] |
| 4 | agent/inbox/inserted | message=A |
| 5 | agent/status | status=running |
| 6 | session turn/start | turn=1 |
| 7 | session agent/inbox/spliced | target=next-step, start=0, removedCount=1, inserted=[] |
| 8 | agent/inbox/claimed | message=A, turn=1 |
| 9 | session step/start | turn=1, step=1 |
| 10 | session user/message | message=A, source=user |
| 11 | model request | index=0, how=ask, userMessagesSeen=["A"] |
| 12 | session tool/call | name=ask_user_question, callId=call_probe_ask |
| 13 | user-questions/request | questions=["q1"], wait=null |
| 14 | INBOX tool pending, before B | status=running, nextStep=[], nextTurn=[] |
| 15 | ACT steer B |  |
| 16 | session agent/inbox/spliced | target=next-step, start=0, inserted=["B"] |
| 17 | agent/inbox/inserted | message=B |
| 18 | INBOX after B steered, tool still pending | status=running, nextStep=["B"], nextTurn=[] |
| 19 | INBOX tool still pending after a quiet pause | status=running, nextStep=["B"], nextTurn=[] |
| 20 | ACT user answers the question |  |
| 21 | session tool/result | callId=call_probe_ask, isError=false, text={"answers":[{"id":"q1","selected":["Yes"]}]} |
| 22 | session step/end | turn=1, step=1 |
| 23 | session agent/inbox/spliced | target=next-step, start=0, removedCount=1, inserted=[] |
| 24 | agent/inbox/claimed | message=B, turn=1 |
| 25 | session step/start | turn=1, step=2 |
| 26 | session user/message | message=B, source=user |
| 27 | model request | index=1, how=reply, userMessagesSeen=["A","B"] |
| 28 | session step/end | turn=1, step=2 |
| 29 | session turn/end | turn=1, reason=completed |
| 30 | agent/status | status=idle |
| 31 | INBOX final | status=idle, nextStep=[], nextTurn=[] |

| final inbox | user messages admitted (in order) | B admitted? |
|---|---|---|
| status idle, nextStep [], nextTurn [] | A, B | yes, in the same turn 1 as step 2, right after the tool result |

### 7b. Blocking ask_user_question pending, steer B, then Stop (keepInbox); later steer C

Probe name `case7b-stop-during-blocking-tool`.

| # | event | data |
|---|---|---|
| 1 | agent/created | source=startup |
| 2 | ACT steer A |  |
| 3 | session agent/inbox/spliced | target=next-step, start=0, inserted=["A"] |
| 4 | agent/inbox/inserted | message=A |
| 5 | agent/status | status=running |
| 6 | session turn/start | turn=1 |
| 7 | session agent/inbox/spliced | target=next-step, start=0, removedCount=1, inserted=[] |
| 8 | agent/inbox/claimed | message=A, turn=1 |
| 9 | session step/start | turn=1, step=1 |
| 10 | session user/message | message=A, source=user |
| 11 | model request | index=0, how=ask, userMessagesSeen=["A"] |
| 12 | session tool/call | name=ask_user_question, callId=call_probe_ask |
| 13 | user-questions/request | questions=["q1"], wait=null |
| 14 | ACT steer B |  |
| 15 | session agent/inbox/spliced | target=next-step, start=0, inserted=["B"] |
| 16 | agent/inbox/inserted | message=B |
| 17 | INBOX after B steered, tool pending | status=running, nextStep=["B"], nextTurn=[] |
| 18 | ACT Stop: cancel({kind:user},{keepInbox:true}) |  |
| 19 | user-questions/request signal aborted |  |
| 20 | session tool/result | callId=call_probe_ask, isError=true, text=Error: ask_user_question was aborted before the user answered |
| 21 | session step/end | turn=1, step=1 |
| 22 | session turn/end | turn=1, reason=aborted:user |
| 23 | agent/status | status=idle |
| 24 | INBOX after Stop, quiet | status=idle, nextStep=["B"], nextTurn=[] |
| 25 | ACT steer C |  |
| 26 | session agent/inbox/spliced | target=next-step, start=1, inserted=["C"] |
| 27 | agent/inbox/inserted | message=C |
| 28 | agent/status | status=running |
| 29 | session turn/start | turn=2 |
| 30 | session agent/inbox/spliced | target=next-step, start=0, removedCount=2, inserted=[] |
| 31 | agent/inbox/claimed | message=B, turn=2 |
| 32 | agent/inbox/claimed | message=C, turn=2 |
| 33 | session step/start | turn=2, step=1 |
| 34 | session user/message | message=B, source=user |
| 35 | session user/message | message=C, source=user |
| 36 | model request | index=1, how=reply, userMessagesSeen=["A","B","C"] |
| 37 | session step/end | turn=2, step=1 |
| 38 | session turn/end | turn=2, reason=completed |
| 39 | agent/status | status=idle |
| 40 | INBOX final | status=idle, nextStep=[], nextTurn=[] |

| final inbox | user messages admitted (in order) | B admitted? |
|---|---|---|
| status idle, nextStep [], nextTurn [] | A, B, C | not by the Stop. It stays parked in nextStep and is admitted only with C, in turn 2 |

## Reproduce

```
node scripts/test.mjs fishball-core --file=zz-queue-probe
```
(from the worktree root). Each row prints `PROBE <case> <json log>`.