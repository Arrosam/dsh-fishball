# Task Board v3 · Home redesign

**Approved by the owner on 2026-12-05 with the recommended answers below, and implemented** (contract §4). The owner had sent the Procedure review back: Home looked too much like a Project page to tell apart at a glance. [Open the clickable mockup](index.html) (Home on the left, a Project page on the right; `?theme=light` or `?theme=dark` forces a theme). It uses a local fixture: no build, worker or live board.

## What differs and why

| | Home (the cockpit) | Project page (a folder) |
|---|---|---|
| **Question it answers** | What needs me, what runs, what is stuck, across everything? | What is in this folder? |
| **Header** | The *cockpit band* with the Fishball mark, Procedures and Settings, on the page's own background and set off from the zones by one divider line (the owner, 2026-12-06, replacing the mockup's dark band: "用普通的背景色，和主区划一条线分离就好"). There's no breadcrumb because Home is the root. | The v3 light title bar, then the sticky breadcrumb (*Home / … / Project*) with Procedures and Delete project. The Home crumb carries the Fishball mark. |
| **First thing below the header** | The **pulse**: one large numeral per open status (In progress, Blocked, Awaiting review, Watching, To do), each with its status colour on top. No bar. Pressing a numeral lists every task in that status across all Projects; pressing it again (or ×) returns to the zones. | The scope summary: *Project + subprojects*, the tally, the v3 stacked bar of its open tasks (restored by the owner on 2026-12-06; Home keeps no bar) and the status counts. |
| **Body** | Zones in priority order:<br>1. **Needs you**, a violet box: Awaiting review and Step review (each with **Approve**), Waiting for you, and Question.<br>2. **Running**.<br>3. **Blocked**: whatever does not need the owner, such as *Needs a session*.<br>4. **Projects**, as tiles.<br>5. **Memos**.<br>Needs you, Running and Blocked show at most 2 rows each; a 3rd peeks half-visible. A zone has no click of its own (the owner, 2026-12-09, replacing 2026-12-06's zone listing): clicking it (its heading, its peek or any plain part) calls its numeral's click — Needs you presses Awaiting review, Running In progress, Blocked Blocked — so that numeral is highlighted and its status listed across Projects; a second press of the numeral (or the listed heading, or ×) returns to the zones. | Child folders as rows, then the folder's own tasks as full cards in status sections, as in v3. |
| **Tasks** | Never shown as cards. Each task is a two-line row: the title (quotes it, as a card does), then its **Project path** (opens that Project) and what it waits on. Only the owner's own action sits at the end. | Full cards with chip, Drop, sessions, steps and note. |
| **Projects** | A two-column **tile grid**. Each tile has its name, rolled-up open counts (coloured dot and number only), its child folders' names, and a violet badge counting what inside needs the owner. Completed roots hide behind *Show completed (N)*. The global procedures open from the cockpit's Procedures button (the owner removed their tile on 2026-12-06). | Child folders as list rows with their tally. |
| **Tone** | Plain band with a divider line, numerals, violet attention box, tiles. | Light, list and cards, as today. |

**Kept consistent:** the status colours, chips, session rows, Approve, the Fishball mark, Procedures and Settings in the top corner, *Show completed*, memos staying on Home only, and the Project page's sticky breadcrumb and summary unit. Both remain one scrollport in the right sidebar.

**Not on Home any more:** the stacked status bar, and the status sections of tasks. Home lists only the zones, so it never looks like a folder.

## Data (no host change)

Everything comes from the existing board frame: `home` counts, the tasks with `project_id` and `project_path`, `wake.state`, `blockedReason`, `review`, step reviews, sessions, the Projects' `subtree` counts and `procedures`. *Needs you* is `awaiting_review`, or `blocked` with reason `step_review` or `waiting_for_owner`, or blocked on a `userFeedback` hook that hasn't resolved. *Running* is any open task with a running session. *Blocked* is the rest of `blocked`. The client derives all of these; the server is unchanged.

## Screens

| Screen | Shows |
|---|---|
| [compare-light](screens/compare-light.png) | Home next to a Project page, light theme |
| [compare-dark](screens/compare-dark.png) | The same, dark theme |
| [home-projects-dark](screens/home-projects-dark.png) | Home scrolled to the Project tiles, the Global procedures tile (since removed) and Memos |
| [home-filter-blocked](screens/home-filter-blocked.png) | The Blocked numeral pressed: every blocked task across Projects |
| [home-procedures](screens/home-procedures.png) | Global procedures opened from the cockpit |
| [tile-opens-project](screens/tile-opens-project.png) | A Project path on Home opens that Project (right pane, outlined) |

## Open questions (recommended answer first)

1. **Q1 Bars on Project pages.** v3 still draws the stacked status bar in the Project summary. The owner's rule is *all progress bars removed*. *Recommend:* remove it there too and keep only the counts, as the mockup does.
2. **Q2 Approve on Home.** *Recommend:* yes, for Awaiting review and Step review rows, the same one-click Approve as on cards. Send back stays in the chat's Waiting for you panel. Waiting for you and Question rows have no action, because they are answered in chat.
3. **Q3 Home title.** *Recommend:* keep *Task board* in the cockpit. The dark band, the numerals and the zones already set Home apart, and the tab title stays the same.
4. **Q4 Tile order.** *Recommend:* tiles with something that needs you first, then by open count, then by name. Completed roots stay hidden until *Show completed*.
5. **Q5 Default Project tasks.** *Recommend:* they appear on Home only through the zones, like every other Project's tasks. Its tile opens it.
6. **Q6 Unassigned sessions.** *Recommend:* keep the existing Home-only *Unassigned sessions* section below the tiles, shown only when there are any (empty in this fixture).
7. **Q7 Narrow panel.** *Recommend:* below 380 px the tiles go to one column and the pulse to three per row, as the mockup's media rule does.
