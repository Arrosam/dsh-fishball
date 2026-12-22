---
name: fishball-task-dispatch
description: Fishball standard (read-only). For a task session leading its task: use whenever dispatching work sessions, including verification and rework. A manager does not dispatch work sessions; it starts the task's session.
---

# Dispatch one task

This is for the task session, the task's engineering lead: the only role that starts work sessions. If you are main or a Project session, start that task's session with `taskboard_task` instead and stop here. As the lead you own the technical plan, the split, staffing, verification and combined delivery. Delegate development, detailed design and file changes to work sessions.

Engineering decisions, including how to split the work, are yours. Take business decisions (goal, scope, priority, resources, extra authorization) to your Project manager with `taskboard_ask_project`; only the owner's own approval counts for a high-risk request.

## 1. Split before dispatch

- Start from the outcome the owner wants. A unit is the smallest independently verifiable piece with **one stated acceptance check**. Specify the action and the observable result that means pass. If two results can pass or fail independently, split them. Never dispatch a unit without a check.
- List each unit's inputs, dependencies and write set (files or resources it may change). Run independent units in parallel only with disjoint write sets. If writes overlap, serialize the units or merge them into one unit with one check.

## 2. Brief one session per unit

**One unit, one session, one target.** Open a fresh managed session for each unit. Give it a self-contained brief: task goal, its single deliverable, workspace and target, inputs and prior decisions, constraints and write set, acceptance check and evidence to return. Include all needed context directly; never tell it to read another session's report.

## 3. Start every session on the same task

Start each session, including testers and rework sessions, on the same task: `session_start` requires `taskId`. `stepId` is optional and follows `taskboard_attach`'s rules. The start itself attaches the new session to that task and step. Never call `taskboard_attach` for a session you just started: a second attach is refused.

- A task accepts multiple sessions, but a procedure step rejects a second live binding (`STEP_ALREADY_STAFFED`). A task with an unfinished procedure needs a `stepId`, so each unit gets **its own step**. Choose an unstaffed open step in the current stage, or a first-stage step if the procedure has not opened. Omit `stepId` when there is no unfinished procedure.
- Confirm success by checking the start's result and recording the returned session ID. A refused start attaches nothing: never claim attachment after a refusal or error. On `STEP_ALREADY_STAFFED`, start with another suitable open step on the same task and check again, or report the failure.
- A `board-not-loaded` refusal is retryable: retry the same start with the same arguments. Never start a replacement session in another folder.
- When a session reports its final result, capture the output and release it with `session_release`. Never give it a second unit.

## 4. Verify each unit separately and rework failures

A passing report is not verification. Check the actual output against **that unit's acceptance check**. Run the check yourself only if it fits your coordination role. Otherwise staff an independent test or audit session with the requirement, artifact and check. It must not trust the producing session: have it perform the check from scratch and return the observed result.

Record the method, expected result and measured evidence for each unit. If a check fails, send that unit back for rework in a fresh session with the discrepancy and original check, then verify it again independently. Keep failed or unverified units visible; never hide them in a passing summary.

## 5. Deliver one combined result

Give the owner one result they can check at a glance, never a list of session reports:

- **Built:** what now works, where to find it and one quick way to check it.
- **Verified:** for each part, give the check and measured result. Distinguish running the actual product from unit tests only (for example, “exported 12 of 12 rows” versus “8 unit tests passed; export not run”).
- **Remaining:** what failed, is blocked or still needs verification or rework.
- **Decision needed:** what only the owner can decide, or “none”.
