# A watch is a prompt and a countdown

[Static mockup](mockup.html) · [English](watch-en.png) · [中文](watch-zh.png) · Base `96d1bbd72`. The owner approved this plan on 2026-12-24 and changed it in three places (below); this text is the plan as built.

Gmail’s removal (`53f4e9d73`) left the list of watch sources empty, so every new watch failed validation. **The source requirement is gone: a watch uses the board’s existing timer and the sessions that already exist.** No new scheduler, session type or queue.

## The owner's answers

1. 「可以，开始写，同时观察也可以由Project为自己创建或者Main session为其他会话创建。」 A Project session can create a watch that wakes itself, and main can create one for any Project's session, any task's own session, or itself (Default Project's manager). “Sessions” are Fishball's main, Project and Task sessions, not work sessions in a connected DSH.
2. 「不限制」 No minimum interval: any whole number of minutes from 1 up, 60 by default. The line with the turns a day is shown for every value.
3. 「继续，下次到点再检查」 A failed check does not pause the watch. That round is dropped, not retried at once, and the card shows that the last check failed.

## Rules

| When | Behaviour |
|---|---|
| Define | `task.watch: {prompt, everyMinutes, target}`. Prompt 1–4,000 characters. A **watching task** is nothing but its watch; its title comes from the prompt's first line unless given. A **work task that already has its own session** may carry a watch too, so main can have an existing task session check something. |
| Whom it wakes | One target: `task`, the task's own session, or `project`, the session of the Project the task is in (main for Default). Both use the wake lanes that exist. |
| Who may write | A task session: its own watch. A Project session: its own Project. Main: watches in every Project, and there nothing else: create watching tasks, change, pause, resume, drop them, and set or end the watch of a work task. The owner: **New watch** on the page (its own session), Edit, Pause, Resume, Drop. Only the woken session reports “found”. |
| Save | Starts a full interval and costs no turn. Changing a paused watch leaves it paused. |
| First check | A watching task without a session gets it now, through the ordinary start; its first brief is the check. If that start fails, its manager is told once and the watch waits until somebody starts the session. With automatic task sessions switched off, only `target: project` can be created. |
| Every check | The deadline moves to **now + interval at expiry**, not at the turn's end, and one check goes to the target. After sleep, a restart or a hold there is **one** late check, then a full interval. |
| Busy | Core hands a check only to an idle session with nothing else waiting, and at once. Otherwise that round is left out for good. The owner's messages, answers, permission requests and worker events therefore always come first, also with a one-minute watch, and checks never pile up or prolong another wake's quiet window. |
| Nothing new | The session ends its turn quietly. No reminder is counted, no report is written, the task's version does not change. |
| Failed | The round is dropped. The card says “Last check failed” with the time and code; it is no failure of the task, so its manager is not woken. |
| Found | `action: "found"` with the check's `armId` and a text: the text is the task's latest report, the watch stops, and tasks waiting for the watching task are released once. |
| Stop | Pause, change, drop and close give up a queued check and the old `armId`, not a running turn. A reopened watching task stays paused; whoever leads it gets the owner's words. |
| Target gone | An archived session, a failed or missing start, a stopped task, a paused board: no start and no wake. The card shows **Waiting** and the reason; the check follows once when that is over. A deleted session cannot be resumed and is never replaced: the card shows that the last check failed, each time. |

**Cost.** One model turn per check, also with no news: every 60 minutes up to 24 a day, every 15 minutes 96, every minute 1,440. The form shows it before saving, and the tools answer it (`turnsPerDay`).

## What was removed

The scheduled-watch machinery: sources and their inventory, the vetted tool root, the `fishball-watch` preset, `watch_finish`, the coordinator over DSH's schedules, calendar windows, stop rules, run history, conversion, their page panels and the package's `./watch`, `./watch-tool-root` and `./watch-finish` exports. Script retirement and the board backups stay, and so does `pluginWakes`.

**Existing cards are not converted.** Old timer, time and task-done triggers keep working; retired scripts and old scheduled watches check nothing. An old scheduled watch that had found its reply still releases what waits for it; nothing new can wait for one. The upgrade does not touch the host's schedules, so they must be deleted by hand first, on DSH's **Automation tasks** page ([release note](<../../releases/unreleased.md>)).
