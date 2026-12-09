# One wake timer for every persistent wake

Status: implemented on `fix/wake-unified-scheduler`, awaiting the owner's review.

## The owner's rule (2026-12-09)

> 所有的持续唤醒功能应该都走同一套逻辑，复用一样的代码，出现这种bug就说明没有复用

Every persistent wake (one that comes back while its condition holds) uses the same timing code. A timing
bug in one of them proves a forked implementation.

## The bug

The task board's gap (`SCHEDULE.wakeGapMs`, 30 s) was measured from the **last wake** core accepted
(`doc.wokeAt`), not from the end of Fishball's turn. A turn that lasted longer than the gap had already
used the gap up by the time it ended, so the next board wake was reserved at that turn's end and core's
`followup` started it right after the reply: Fishball was never idle between the two. The owner expects
a persistent wake only when Fishball is truly idle: no turn open, and the gap measured again from the end
of each turn.

## Inventory of wake trigger points (staging `3f1c8e78`)

Persistent wakes, which repeat while their condition holds:

| # | wake | where | trigger | timing before this change |
|---|---|---|---|---|
| 1 | Task board wake polling: unattended `in_progress` work, due procedure steps, unlocked blocks (`time`, `dependency`, `feedback` hooks) | `amenities/taskboard/index.js` (stop detection) → `src/scheduler.js` `plan` / `createScheduler` | every completed manager turn end (`turn/end` → 250 ms settle or idle edge → `evaluate(stopKey)`) | its own gap: `now >= doc.wokeAt + wakeGapMs`, `wokeAt` set when core accepted the last wake; its own `settleMs` timer |
| 2 | Watching hook fires (watch polls; a `watching` task that fired or has no arm) | `src/watches.js` (`resolveWatches`, poll runner) → the same `plan` | a fired watch's notice joins the outbox and rides the next stop | same as 1 |
| 3 | Reopen / Send back repeats (a standing owner instruction) | `src/owner.js` (first notice) → `plan` (`wakes[unit].owner`, `WAKE_TEXT.ownerRepeated`) | repeated on each later stop while the unit awaits Fishball | same as 1 |
| 4 | Undecided managed-session request reminder | `dsh-fishball/packages/core/src/manager/pending-requests.js` | the end of a work turn | none: sent at once from `turn/end`; core's `followup` queued it behind any turn that had started |
| 5 | Heartbeat | `amenities/heartbeat/src/heartbeat.js` | the end of a turn that entered a step (`turns.js` `lastEnd`) | its own `setTimeout` from that turn end, cleared at `turn/start` |

Wakes that are **not** persistent and keep their timing (each is one event, not a condition that
repeats):

| wake | where | why it is out of scope |
|---|---|---|
| Connector event batches | core `events/delivery.js` (quiet window, `WAKE` settings) | one batch per event set; the quiet window batches, it does not repeat |
| Scheduled reminders (`schedule_*` tools) | core `manager/reminders.js`, `reminder-schedule.js` | the owner's own calendar times; firing at the stated time is the contract |
| Mail triage wakes | `amenities/mail-triage` → core `manager/mail-wake.js` | one wake per mail; core gates the handoff, mail-triage paces it |
| Task board reports, closes, Project deletion notices | `src/updater.js`, `src/close.js`, `src/project-service.js` | `wake: false`: they never wake |
| First delivery of the owner's Reopen / Send back | `src/owner.js` | the owner's own action, like a message from them: it goes when Fishball is idle (only its repeats, row 3, are persistent) |
| Watchdog patrol | `amenities/watchdog/src/patrol.js` | checks supervised sessions; never wakes Fishball |

## The shared rule

`fishball-shared/idle-wake` (`createIdleWake`, `idleDueAt`, `IDLE_WAKE`) is the one implementation:

- a wake is **requested** by its owner (the board at a stop, the reminder at a work turn end, the
  heartbeat at a stepped turn end); a new request replaces the old one;
- it is **due** at `latest turn end + gap`. `turnStarted()` stops the countdown, `turnEnded(at)` starts
  it again from `at`, so the gap is measured from the end of Fishball's latest turn, never from the
  last wake;
- it fires only while **truly idle**: no turn open since that end, and the caller's `isIdle()` (the task
  board: the manager agent reads `idle`). Due but not idle, it waits for `poke()` (the idle edge);
- the callback gets `still()`, true only while no turn has started since the firing, so an asynchronous
  step (the board's target refresh, the reminder's reads) checks again before it notifies, and `again()`,
  which asks for the same wake after the next turn's gap unless it was withdrawn or replaced since (both
  the board and the reminder use it, so an owner Stop that withdrew a wake is never undone);
- `quiet()` tells whether Fishball is truly idle now; the board hands off a wake it reserved at a stop
  only while it holds, so one left over when a turn started (even a failed one) waits for that turn's gap.

Gaps: `IDLE_WAKE.gapMs` (30 s, the owner's board gap of 2026-12-05) for the board and the
undecided-request reminder; the heartbeat passes the owner's `intervalSeconds` setting as its gap.

## Changes per path

- Task board (rows 1–3): a completed turn end requests the stop on the shared timer; `evaluate(stopKey)`
  runs only when it fires. `plan` has no gap of its own any more (`wokeAt`, the gap deadline and the
  250 ms settle timer are gone). A turn start or the owner's Stop withdraws the requested stop, as it
  dropped the pending one before. A board wake core accepted (a stop's wake, or the first delivery of a
  Reopen / Send back) supersedes a pending stop the same way: that wake starts a turn, whose end brings its
  own stop. A failed turn's end gives no stop but still ends in an evaluation after its gap, so a wake
  reserved before it is handed off. A restart's bootstrap stop is requested with the last turn end's time.
- Undecided-request reminder (row 4): a work turn end requests it; it goes after the gap if no turn
  started. A turn that starts first (a board wake, the owner's message) postpones it to that turn's end
  plus the gap; a newer work turn end replaces it; the owner's Stop withdraws it.
- Heartbeat (row 5): its timer is the shared one, with its own anchor (`lastEnd`) and gap (the interval).
  Its rules (count, cooling, late drop, no catch-up of an overdue gap) are unchanged.

## Open points for the owner

- Two persistent wakes due in the same idle period (the board and the undecided-request reminder share
  the 30 s gap from the same turn end; the heartbeat's interval may coincide) each check `still()` before
  they notify, but core's `notify` cannot be withdrawn: if both notify before the first wake's
  `turn/start` arrives, core queues the second behind the first turn and it starts right after it. Closing
  that fully needs one idle-wake per manager owned by core and offered on the `fishballInstance` contract
  (an API change of the v2 host contract), or core dropping a queued `wake: true` notice once a turn has
  started since it was sent. Not done here; say which you want.
- The reminder is not persisted: a restart inside its 30 s wait loses it until the next work turn ends
  (before, only a restart between the turn end and the send could).
- The undecided-request reminder used to go at once at a work turn end; it now waits the same 30 s idle
  gap as the board. Say if it should use another gap.
- The first delivery of Reopen / Send back stays immediate once Fishball is idle (it is not a repeat).
  Say if it should wait the gap too.
