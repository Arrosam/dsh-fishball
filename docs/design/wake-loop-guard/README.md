# Wake-loop guard (FIX-WAKELOOP)

Owner decision 2026-12-20. A Fishball manager (main for Default Project, a Project session for its own Project) that
answers a task wake by doing nothing (for example after the owner said “先别动”) used to be woken again after every
completed turn, forever. This note fixes thresholds, backoff and how an ineffective answer is detected. It reuses the
existing projected userFeedback question card; there is no new UI.

## Scope

- Manager lanes only: main’s turns for Default Project tasks and each Project session’s turns for its own tasks
  (`board-context.js` `managerTurn`). A task’s own task Session lane (`taskSessions`, on by default since 2026-12-22) is counted the same way but ends
  otherwise (owner decision 2026-12-22, DESIGN §42.11): after `STALL.taskReminders` (3) reminders in vain it is reminded no
  more and its manager is told once; a reminder whose turn ended in an error, was cut by a restart or was stopped on purpose does
  not count (owner, 2026-12-24, card question-f916811e);
  no backoff, no automatic block, no owner card.
- Turns longer than the queue’s quiet window count the same (2026-12-24). At a turn’s end nothing is added while a reminder still
  waits for a task’s Session. On a manager lane the waiting notice is replaced; one read all the same is recorded and its turn
  judged, unless the unit already backs off.
- Per woken unit (a task, or a step of its running procedure), keyed like the existing `wakes[unitId]` record.
  Nothing affects other tasks, other units, event arrival or the core quiet window.

## Detection: an ineffective answer

- When core admits a unit’s pending board wake (`settleFact`, outcome admitted) the board records the unit’s
  **handling mark** beside the existing `admission`: `wakes[unitId].admittedMark = [task.version, active bindings with their lastReport time]`.
  `task.version` rises on every task or step change (status, block/hook, review, note, additions, steps, Project move,
  a resolved hook); the bindings change on attach/detach and on an attached session’s return (its report).
- At the next **completed turn end of the unit’s manager lane** after that admission, while the unit is still eligible
  (still `in_progress` unattended / unlocked / an unarmed or fired watching task / a due step, with no session running
  or waiting), the answer is judged once:
  - mark unchanged → one **ineffective answer**: `stall.count += 1`;
  - mark changed → the task was handled: the stall record is removed (count back to 0), ordinary follow-up.
- Anything that clears the wake condition (blocked with a hook, awaiting_review, done, dropped, a running or waiting
  session, a step run change, a re-arm) already removes the unit’s wake record; it removes the stall record too.
  Any later change of the mark while a stall stands (even outside a judged turn) also removes it.
- A turn end with no newly admitted wake of the unit (the owner chatting, another task’s wake) judges nothing.
- A lane turn end that is not judged (the owner’s Stop, a failed or cut turn, a turn while the board is paused) and a
  restart **consume** the lane’s admissions unjudged (`wakes[unitId].judgedSeq`): a wake the manager never answered in a
  completed turn is never counted, so the owner’s next chat turn does not judge it.
- The mark is task-level: any change of the task (even the board’s own block of a sibling step, or a watch fire) resets
  every unit’s stall. Accepted: it only makes the guard more lenient.

Stored state (additive, in the persisted `wakes` map): `wakes[unitId].stall = {count, seq, mark, dueAt?}`, plus
`admittedMark` and `judgedSeq` beside the existing `admission`.

## Thresholds and backoff (`SCHEDULE`-side constants `STALL` in `constants/scheduling.js`)

| constant | value | meaning |
|---|---|---|
| `promptAfter` | 1 | from this many ineffective answers on, the unit’s wake entry carries the strengthened text |
| `blockAfter` | 2 | at this many, a blockable unit is blocked automatically on a question card (the hard cap for work units) |
| `maxIneffective` | 4 | hard cap for a unit that cannot be blocked (a watching task): no more follow-ups until its mark changes |
| `backoff.firstMs` / `factor` / `maxMs` | 5 min / 2 / 60 min | delay of the next follow-up after the n-th ineffective answer: `min(maxMs, firstMs·factor^(n−1))` |

- After an ineffective answer the unit is **not** followed up at the lane’s turn ends any more; its follow-up is due at
  `stall.dueAt`. The board’s scheduler timer includes the earliest future `dueAt`; when it passes, one follow-up for
  that unit is queued (its own fact, like a turn follow-up), not while the owner’s Stop pauses the board. A quiet or
  resumed unit never starts its task’s restart recovery. Other tasks keep their ordinary per-turn follow-ups.
- So a work unit sees: wake → ineffective → (5 min) strengthened wake → ineffective → automatic block. A watching task
  (main cannot block it) sees 5, 10 and 20 min backoff and then no more wakes until it is handled.

## Strengthened wake text

From `promptAfter` on, the unit’s entry adds one line after its Why: it is still waking you, your last N turn(s) after
its wake ended without a clearing action, ending the turn did not clear it, take one of the options below (which stay
filtered to what is valid now); when blocking is valid it also says that waiting for the owner means a block with a
userFeedback (or time) hook, and that the board will block it on a question card if this wake also ends without one.

## Automatic block

- At `blockAfter`, in the same commit as the judged turn end, a unit whose move to `blocked` the status rules allow
  now (`transitionRefusal` → blocked, or the same-status re-block of an unlocked unit) is blocked with
  `block = {reason, hook: {kind: "userFeedback", question}}` through the ordinary `normalizeBlock` (projected
  question). The card shows in the owner’s waiting deck (main, or the Project conversation by Project id), in the
  DSH language preference (en/zh) at creation. Answering it resolves the hook (existing `answeredBlock`), which wakes
  the manager as an ordinary unlocked block. When the unit had a standing owner instruction (Send back, Reopen), the
  question quotes it, because the block ends that instruction’s repeats.
- One non-waking context fact tells the owning manager that the board blocked the task and why. No follow-up is
  queued, so the automatic flow wakes nobody. A unit with a pending owner question is not eligible, so a second card
  for the same stall is impossible; a new stall (after the owner answered) can file a new card.

## Prompts

Core main and Project personas and the board guides add one rule: when the owner says to wait/hold off on a task, or
you decide not to act on it this turn, set it blocked with a valid hook (userFeedback, time or dependency) before
ending the turn; never end a turn while a task still wakes you.

## Assumptions (owner did not give numbers)

- The numeric values above are this implementation’s choice; they are constants, not settings.
- “Version change resets” is taken literally: any task/step change or attach/detach counts as handling.
- A watching task cannot be blocked, so it gets the backoff and the hard cap but no card.
- The task-session lane keeps its behaviour (the report was about manager sessions).
- Open question for the owner: a unit with a standing owner instruction is counted and auto-blocked like any other
  (its instruction is quoted on the card); exempting it instead would need an owner decision.
- Existing tests that asserted “a task wakes after every completed turn, with no limit” encoded the superseded rule and
  were updated to it.
