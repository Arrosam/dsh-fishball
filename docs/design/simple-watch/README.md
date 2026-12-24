# A watch is a prompt and a countdown, and every check is a new session

[Static mockup](mockup.html) · [English](watch-en.png) · [中文](watch-zh.png) · Base `96d1bbd72`. Approved by the owner on 2026-12-24 and changed by him the same day; this text is the plan as built.

Gmail’s removal (`53f4e9d73`) left the list of watch sources empty, so every new watch failed validation. **The source requirement is gone: a watch is a prompt that runs again and again, each time in a session of its own, on the board’s existing timer.** No new scheduler, queue or stored record beside the task.

## The owner's decisions

1. 「可以，开始写，同时观察也可以由Project为自己创建或者Main session为其他会话创建。」 A Project session creates watches in its own Project, main in every Project, a task session on its own task, the owner on the page.
2. 「不限制」 No minimum interval: any whole number of minutes from 1 up, 60 by default. The line with the turns a day is shown for every value.
3. 「继续，下次到点再检查」 A failed check does not pause the watch and is not repeated before its time. The card shows it.
4. 「每次检查都是一次新建会话」 Every check of every watch runs in a newly created session; no check wakes main, a Project session or a task session. This replaced the first version, in which a check woke an existing session (and two watches of one session could keep each other from checking).
5. A find is told once to the session that manages the task, and that session tells the owner.
6. A work task that only waits for a watch it set itself is not reminded and not reported as stuck. Archiving a Project stops its watches. A move to another Project pauses a running watch.
7. 「保存但隐藏」 Check sessions are ordinary stored sessions, hidden from the sidebars. 「默认都不能用，由你点名允许」 Connected external tools are off for checks, except those he names in the settings. A check changes no file and every permission request is refused; it may read files and reach the web.
8. 「相对DSH尽量少的做改动」 DSH's interfaces are used as they are.

## Rules

| When | Behaviour |
|---|---|
| Define | `task.watch: {prompt, everyMinutes}`. Prompt 1–4,000 characters. A **watching task** is nothing but its watch, and never has a task session; its title is the prompt's first line unless given. A **work task** may carry a watch too. |
| Who may write | A task session: the watch of its own task. A Project session: its own Project. Main: watches in every Project, and there nothing else. The owner: New watch, Edit, Pause, Resume, Drop. |
| Save | Starts a full interval and costs no turn. Changing a paused watch leaves it paused. |
| Every check | When the countdown ends, the deadline moves to **now + interval** and core runs one check. At most **one per watch** (a round that comes due meanwhile is skipped) and **three at once** on the whole board, the longest overdue first. After sleep, a restart or a hold there is **one** late check per watch. |
| What a check knows | The prompt, the time, the last check, what was already reported, and a note of up to 1,000 characters that an earlier check left (“price was 42”). |
| What it may do | Read files, run commands in DSH's read-only sandbox, open web pages with them, and use the connected tools the owner named. Everything that needs a permission is refused at once. |
| How it ends | One tool call, `watch_result`: `nothing`, or `found` with a text. No call, a failed turn, no session or ten minutes without an answer: failed. Then the session is closed. |
| Nothing new, or failed | Only the card changes. Nobody is woken, no reminder is counted, the task's version stays. |
| Found | The watch stops, the card shows the text, tasks that wait for the watching task are released once, and the managing session (main for Default) is told once. A work task's own session is told once too, whoever set the watch and whatever the task waits for: by its reminder, which comes anew, or by a notice of its own when it is not due (blocked, in review, its work sessions run). |
| Waiting for its own watch | A work task whose session set the watch is not reminded that it stands still. Whatever else needs that session wakes it as without a watch: a hook that resolved, a step that became due, a finished procedure to hand in, work the owner sent back or reopened, a work session that stopped or went away without a report. A report itself is delivered to the session, so it needs no reminder. Setting the watch again says that the task only waits for the watch, with those needs known; a manager’s change does not. |
| Stop | Pause, change, move, drop and close cancel a running check; its answer counts no more. A reopened watching task stays paused, and its manager gets the owner's words. |
| Not now | While the board is paused, the task is stopped or its own Project is archived, nothing is checked and a running check is cancelled. The card shows **Waiting** and why; one check follows when it is over. |

**Cost.** One model turn per check, also with no news: every 60 minutes up to 24 a day, every minute 1,440. The form shows it before saving, and the tools answer it (`turnsPerDay`).

**Disk.** DSH deletes no session. In the trial each check left about 15 KB; real ones are larger. That is at least 0.4 MB a day for an hourly watch and 22 MB for a one-minute watch. A session kept in memory only was tried and left out: it works only with classes DSH exports for storage providers, outside what it documents, and still leaves a file.

**Connected tools.** DSH's sandbox does not reach a connected (MCP) tool, so one that sends an email would do so with nobody asked. A check's tool list is therefore an allowlist. The owner switches single tools on under Fishball settings → **Approvals & wake** → **Connected tools for watch checks**, picked from what is connected; no agent can change it. A named tool that is not connected is simply missing.

## What was removed

The scheduled-watch machinery: sources and their inventory, the vetted tool root, the `fishball-watch` preset, `watch_finish`, the coordinator over DSH's schedules, calendar windows, stop rules, run history, conversion, their page panels and the package's `./watch`, `./watch-tool-root` and `./watch-finish` exports. Script retirement and the board backups stay, and so does `pluginWakes`.

**Existing cards are not converted.** Old timer, time and task-done triggers keep working; retired scripts and old scheduled watches check nothing. An old scheduled watch that had found its reply still releases what waits for it; nothing new can wait for one. The upgrade does not touch the host's schedules, so they must be deleted by hand first, on DSH's **Automation tasks** page ([release note](<../../releases/unreleased.md>)).
