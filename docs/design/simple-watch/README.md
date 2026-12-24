# A watch is a prompt and a countdown

[Static mockup](mockup.html) · [English](watch-en.png) · [中文](watch-zh.png) · Base `96d1bbd72` (`b28e05af3` + `bda211269`).

Gmail’s removal (`53f4e9d73`) left `WATCH_SOURCE_MANIFESTS` fixed and empty. Every new watch fails validation. **Remove the source requirement and use the board’s existing timer and task session.** No new scheduler, session type or queue.

## Decisions

| When | Recommended behaviour |
|---|---|
| Define | On a `watching` card, `watch: {prompt, everyMinutes}`. Require nonblank text (existing 4,000-character limit) and **15–1,440 whole minutes**: keep today’s floor, allow once a day. Use existing arm ID, state and absolute `dueAt` for runtime only. Derive the card title from the first nonblank line, clipped to the title limit. No separate brief, source or stop rule. |
| Create or edit | Main/Project uses `taskboard_add` (kind `watching`, infer status) or `taskboard_update` (id, expectedVersion, complete watch). Owner uses **New watch** in the current project or **Edit** on the card. Owner routes call the same scoped, version-checked writes. Save starts a full interval; editing a paused watch leaves it paused. No turn on save. |
| First expiry | Defer the usual add handoff. If unbound, reuse `taskboard_task`’s start path (reserve → ensure → bind), with the prompt as the first brief. That **is** the wake; never also enqueue it. Task sessions default on; if disabled, refuse activation, never substitute main or Project. |
| Every expiry | `scheduler.plan` → `resolveWatches` advances `dueAt` to **now + interval at expiry**, not turn end. Commit at most one task-only fact with that change. Send the prompt and arm ID via `enqueueForTask` under normal task permissions and approvals. |
| Busy or late | Skip if a start or fact is pending or a bound session fails `taskRecoverable`. Recheck idleness at enqueue; discard busy, stale or refused ticks instead of retrying publication. Key by arm and deadline. After sleep or restart, take **one late wake** if free, then a full interval. No catch-up on idle. |
| Nothing new | End quietly. The arm stays active, never “fired” or “unarmed” on a tick. Treat timer input like manager words, not a reminder in `board-context`: no stall count, no fake progress. The three-unanswered-reminder limit still applies to ordinary work. |
| Found | Extend `taskboard_watch_own` with `{action: "found", armId, text}`. For the bound session and current active arm only, save the ordinary latest report and mark fired in one write. Clear the deadline and release dependents once. No legacy re-arm reminder or self-drop. |
| Pause or close | Pause clears the deadline. Resume starts a full interval. Pause, edit, drop and close invalidate pending input (including an unadmitted first brief) and old arm IDs, not running turns. Respect board pause, Stop and close holds. Reopen paused. |
| Failure | Pause on failed start or turn. Show the failure and tell the manager once. Drop failed-turn messages; never retry automatically. On explicit resume use the current prompt at next expiry, not a saved brief or generic continuation. |

**Cost.** Each delivered check costs one model turn, even with no news. Every 15 minutes means up to **96 turns/day or 2,880 in 30 days per watch**; hourly means 24/day. A floor limits frequency, not spend: context, tools, model and watch count vary. Default the form to 60 minutes and show turns/day before saving and in tool results. Keep Pause visible; no new budget system.

## Remove the scheduled-watch machinery

DSH 0.3.0-rc.2 (`@deepseek-ai/dsh-schedule` README and `lib/index.js`) persists schedules independently. Today’s RRULE targets `new`, so checks can overlap. Even `every` targets a fixed cadence, not the board’s pause, close and failure rules. Keep one clock: the board already persists deadlines and core already checks task availability (`main/index.js:taskRecoverableFor`).

Estimated product diff, grouped under `amenities/taskboard` (`src/` implied for server modules). Tests and docs excluded.

| Files | Remove / replace | − | + |
|---|---|---:|---:|
| `watch/**` (5,128 lines), `constants/watch-sources.js` | Delete sources, inventory, vetted tool root, provider IDs, fresh-session coordinator, calendar/window compiler, receipts, reply criteria, `watch_finish`, dedupe, durable reports, run history, conversion and read models. Keep script retirement, shared backup helpers, minimal classification and pause/resume. | 4,900 | 35 |
| `index.js`, `package.json`, `service.js`, `store.js`, `view.js`, `watch-routes.js` | Remove host port, exports, conversion journal checks and schedule setup; wire owner writes and compact view. | 250 | 95 |
| `board.js`, `watches.js`, `scheduler.js`, `board-context.js`, `handoff.js`, `task-lead.js`, `blocks.js`, `owner.js`, `wake.js` | Replace v2 branches with validation, due check, first brief, cancellation and found. | 130 | 180 |
| `project-{entries,tools,prompt}.js`, `task-entries.js`, `prompt.js`, `constants/{host,transitions,script-watch}.js` | Remove convert, refusals and “no source” advice. Teach the two fields and quiet checks. | 65 | 35 |
| `client.js`, `client.{watch,board,cards,resources,style}.js` | Remove source chips, health, evidence, checks, stop rules and chat conversion. Reuse WatchCard, panel, inputs, buttons and page clock. | 390 | 140 |
| `dsh-fishball/packages/core/` → `cordis.patch.yml`, `src/{persona,main/index,wake-queue/queue}.js` | Delete `fishball-watch` preset and old re-arm advice; guard watch enqueue only. Keep `pluginWakes` unchanged. | 30 | 25 |
| **Total** | **About 5,255 fewer lines** | **5,765** | **510** |

**Existing cards.** No migration or automatic conversion. Keep legacy timer/time/task-done behaviour and retired scripts inert. Read schema 2 as inactive history, not an unarmed watch; preserve prior `firstReplyAt` for dependencies. No new waits on inactive cards. Removing the preset does not delete host jobs: remove those manually before upgrading, not by scanning all schedules. Refresh the guides and release text changed in `bda211269`. Release note:

> Legacy triggers stay as they are; before upgrading, delete old Fishball Watch schedules in Automation, then recreate any scheduled watches you still need with a prompt and interval and relink waiting tasks.

### Implementation tests

- Tool/page parity in both languages: blank, 4,000/4,001 characters, 14/15/1,440/1,441 minutes, fractions, stale edits, wrong project, disabled sessions.
- Fake clock: no early turn; first brief once, same session thereafter; concurrent evaluations, pending publication, slow turn across three ticks, sleep and restart never queue a second check.
- Four empty checks stay active; ordinary reminders still stop at three. Found releases a waiter once. Pause/edit/drop racing delivery suppresses stale prompts; old turns cannot finish replacements; failure tells once and never replays.
- Load mixed old cards without rewriting them. Verify script retirement, manual host cleanup, unchanged plugin wakes and no remaining preset, source controls or obsolete advice.

### Owner decision

**Is up to 96 turns per watch per day acceptable?** Recommend yes, with the 15-minute floor, hourly default and visible cost estimate. This is a spending choice, not a technical minimum.
