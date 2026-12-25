# Unreleased

Changes on the development branch after [1.3.1](<1.3.1.md>). Move them into `<version>.md` when a version is
released, and update the links to this file.

## Incompatible changes

- **The connector's two extension services are removed: `dshConnectorSessions` and `dshConnectorToolOverrides`**
  (the owner, 2026-12-22). This breaks every third-party plugin that injects either service. There is no
  replacement.
  - **`dshConnectorSessions`** is gone with all its members: `delegates` (deciding a managed session's permission
    requests before its manager), `rootOf`, `managerOf`, `read`, `stop`, `start` (with `afterManaged`),
    `startInput`, `startOutput` and `startDescription`.
  - **`dshConnectorToolOverrides`** (`apiVersion: 2`) is gone: a plugin can no longer register a tool under a
    built-in tool's name. The built-in tools are always the connector's own. The connector page's **Tool
    overrides** tab and the `overrides` field of its settings state are gone too.
  - **Types:** `host-services/sessions.d.ts` and `host-services/overrides.d.ts`, and their exports.
  - **`dsh-agent-connector/mcp-schema`:** `DELEGATE_OUTCOME`, `SETTLED_BY.delegate`, and the optional `delegate`
    field of a permission offer and of a settlement. Permission requests of a managed session always go to its
    manager.
  - **What an affected plugin sees:** a plugin that waits for a removed service (`ctx.inject([...])`) stays
    pending without an error; one that reads it directly (`ctx.get(...)`) gets `undefined`.
  - **Versions affected:** `dshConnectorSessions` shipped in `dsh-agent-connector` 1.1.0-alpha.1 to 1.3.1,
    `dshConnectorToolOverrides` in 1.2.0-alpha.1 (v1) and 1.3.0 to 1.3.1 (v2). Every later version is without them.
  - **Unchanged:** `dshConnectorTools` (a plugin's own `<namespace>.<name>` tools and events),
    `dshConnectorHandover`, `dshConnectorTokens` and `dshConnectorUi`.

- **All automatic grants made before this version stop, whoever made them.** The upgrade deletes every stored standing
  grant (`approval_answer` with `grant`), those of other managing agents and software included, because a stored grant
  does not say what made it (the owner, 2026-12-24). Affected sessions ask again; make new grants where you still want them.
- **The connector judges the risk of a permission request itself.** Offers and prompts carry `assessment`. A grant can be made
  and used only for a call it assesses as low, whatever `risk` the answer names. A request whose arguments are incomplete,
  or in which a masked credential may be what runs or is acted on, is refused to every agent (`arguments-incomplete`).
- **`ask_user` takes no `approve` option and no `request` any more.** To ask about a permission request a session gives only
  `approval: {requestRef, reason}`. Approvals given or asked before the upgrade no longer count.

- **The task board no longer runs saved Bash scripts to watch for something (script watches, `poll`).** The rest of a task
  session's own command use is unchanged, and so are existing timer, time and task-done triggers.
  - **On upgrade** an unfinished script watch stops and its card says "Script watch retired — needs attention"
    (「脚本监视已停用，需处理」). It never counts as met: tasks that wait for it stay blocked, and the sessions responsible are told once.
    If you still need the check, create a new watch with a prompt and an interval (below), make the waiting tasks wait for it, and
    drop the old card. Existing timer, time and task-done triggers keep working.
  - **Copies of the board from before are kept**, with the scripts in them:
    `storages/fishball_task_scopes_v4.pre-script-watch-<time>.json.bak` and, after an upgrade from 1.3.1, also
    `storages/fishball_task_scopes_v4.pre-watch-v2-<time>.json.bak`. They and the old `.fishball-taskboard-watches` folders may
    hold sensitive content; delete them by hand.
  - **For plugin authors:** the refusal entry `taskboard_write_watch_hook` and `WATCH_TOOL.writeWatchHook`
    (`fishball-taskboard/watch`) are gone, and so are the example script and `TASKBOARD_WATCH_STATE_DIR`. Keys starting with
    `fishball-task-wake:` are now refused by `manager.enqueueWake` and `manager.notify`.

- **The scheduled watches of earlier builds stop.** They, their sources (Gmail was the last), the `fishball-watch` agent preset,
  `watch_finish` and the tools `taskboard_watch_pause`, `taskboard_watch_resume` and `taskboard_watch_convert` are gone, and so
  are the package entries `fishball-taskboard/watch`, `/watch-tool-root` and `/watch-finish`.
  - **Before you upgrade, delete the old Fishball Watch schedules by hand** on DSH's **Automation tasks** page (「自动化任务」). The upgrade does not touch
    them; one that stays would go on starting sessions with a preset that no longer exists.
  - **Old watches are not converted.** Their cards stay as history and check nothing. Create a new watch with a prompt and an
    interval for each one you still need, change the tasks that wait for the old card to wait for the new one, then drop the old card.
    What an old watch had already found still counts.

## Changes

- **A watch is now a prompt and a countdown.** Every so many whole minutes (60 unless you choose otherwise, from 1 up) the prompt
  runs once in a new session of its own. When it finds what it was waiting for, the watch stops, the tasks waiting for it go on, and
  Fishball's main chat or the Project session tells you. See [the design](<../design/simple-watch/README.md>).
  - **You** create one with **New watch** on the task board, and can edit, pause, resume or drop it there. **A task session** can set
    one on its own task, **a Project session** in its own Project, and **the main chat** in every Project. In another Project the main
    chat can change watches only, nothing else.
  - **Every check costs one model turn, even when nothing is new**: every hour up to 24 turns a day, every minute up to 1,440. There is
    no lower limit on the interval; the form shows the number before you save.
  - **Every check is kept on disk** as a session that no sidebar shows, because DSH cannot delete one: at least 0.4 MB a day for an
    hourly watch, 22 MB for a one-minute watch.
  - **What a check may do:** read files on this computer, run commands and reach the web, so it could also send what it reads there. It
    cannot change files, and every permission request is refused without asking you. It cannot use connected (MCP) tools such as mail
    unless you switch single ones on in Fishball settings → **Approvals & wake** → **Connected tools for watch checks**. **A tool you
    switch on runs without asking you, every time.**
  - A check never interrupts a conversation. At most three run at once; after sleep or a restart each watch gets one late check. A failed
    check is not repeated at once; the card says so, and the watch goes on.
  - Archiving a Project stops its watches until you restore it, and moving a task to another Project pauses its watch.
- **Any Project can be archived, whatever tasks it has.** Its sub-Projects are archived along with it, and everything that works
  on its tasks stops at once. When you restore it, they come back and the unfinished tasks go on; a sub-Project you had archived
  before stays archived. If the main chat or a Project session wants to archive a Project with unfinished tasks, you are asked first
  on a card. Questions its tasks had asked you stay open, and your answers reach them after the restore.
- **An archived Project is out of sight for Fishball.** The main chat and the Project sessions no longer see it, its sub-Projects or
  their tasks, and look at archived ones only when you ask for them. A new Project may take its name; when you restore the old one,
  it comes back as "Name (2)". Your page shows archived Projects as before.
- **A plugin can tell one task that something changed**: `fishballInstance.manager.enqueueWake({taskId, key})`. The operator
  grants it per plugin, Project and task in core's `pluginWakes` setting; nothing is granted by default. It is a notice only,
  never your words or an approval. See [fishball-core's README](<../../dsh-fishball/packages/core/README.md>).
- **Each Project has its own session.** In 1.3.1 a Project was only a folder for tasks, and the main chat managed them all. Now a
  new Project gets a session that manages its tasks and reports; the main chat keeps the overview and manages only the
  tasks in the Default Project. Press a Project in the sidebar to open its session and talk to it directly. Project
  sessions use the main chat's model. Projects from 1.3.1 get a session only once they are started (see the upgrade notes).
- **The main chat is called "Everything" in the sidebar** and stands above the Project sessions, always in view. The settings call it
  Fishball.
- **The sidebar is the only list of Projects**, with a search box and the archived ones; the task board shows one Project at a time. A light
  beside a Project's name is red when its last reply failed, yellow when it waits for you and green when something is unread.
- **Fishball and each Project can have a look of their own:** Fishball's icon and colour are in **Settings → Fishball → General**, a Project's
  icon is on its page. A card names the Project it comes from and leads to its session.
- **Next steps.** When the last open task of a board is closed, the board suggests up to two next steps. Pressing one quotes it into
  the message box and sends nothing. Each round of suggestions costs one model request.
- **Projects can be nested four levels deep**, the Default Project included. A Project session can ask and search the Projects above and
  below its own.
- **The DSH targets in the sidebar are one line now**, which shows whether one of them needs you. Press it to open the list;
  the Project sessions get the room.
- **Only the main chat can create Projects.** A Project session that needs a sub-Project tells you which one and why; ask the
  main chat to create it.
- **New tasks get their own task session at once** (`taskSessions` is now on by default). A stored `false` is kept, and
  existing tasks get no session.
- **A task session that failed to start is not retried automatically**, not even by a restart. Its Project session (the
  main chat for a Default task) is told once and decides whether to start it again or ask you.
- **A Project whose start failed is not retried automatically either.** The main chat is told. Press the Project
  in the sidebar to see the reason and **Retry start** (「重试启动」), or ask the main chat to start it again. A start that a restart only interrupted still goes on by itself.
- **New approval cards.** The system writes the card from the real request: what runs, where, with which access, and why it is
  risky; the session adds only its reason. "Allow once" stands above "Reject", and text without a choice is a rejection.
- **Plain tests, builds and local git commits do not ask you.** `npm test`, `make`, `git add` with
  paths inside the session's own folder, `git commit -m …` and a few more count as low risk when they run alone in that
  folder. `git add -A`, `--all` or `-u` and `git commit -a` still ask: they reach the whole repository. A script or git
  hook can still do more.
- **Task sessions lead the work and approve it.** They allow low-risk, reversible requests that serve the task's goal on
  their own. Fishball's main chat and Project sessions can no longer start or direct work sessions. High-risk requests,
  `danger-full-access` always among them, still need your card.
- **Task sessions have their own model and reasoning effort** in Fishball's settings; unset follows the main chat.
- **Installing a plugin into Fishball from a local folder works now.** Before, Fishball could not start any more after such an
  install, not even after an uninstall. Fishball loads the plugin's code directly from that folder: an edit applies at the next
  restart, and if the folder is moved or deleted, Fishball starts without the plugin. Before you install a tarball or Git copy
  of the same plugin, uninstall it and restart Fishball, or pnpm removes the `node_modules` in your folder.
- **Fishball no longer checks installed plugins before it starts.** Plugins with many files, and plugin folders that lead
  outside Fishball, start as in DSH.
- **You can install, update and uninstall plugins on Fishball's own Plugins page.** In a Fishball that runs inside your DSH
  this failed in 1.3.1. It now uses your DSH's package manager and its registry and proxy settings, and a change applies at
  once. Installing from your DSH's Plugins page still works. Fishball itself is updated, uninstalled and switched off
  in your DSH, not on its own page.
- **The Fishball tab on your DSH's Plugins page works again**, and so does taking over your DSH's models. With 1.3.1 on DSH 0.3.0
  every request of both was refused.
- **An idle task session is reminded three times, then left alone.** If three reminders in a row change nothing, its manager
  (the Project session, or the main chat for a Default task) is told once and decides what happens next. Progress on the task or
  a new message to it starts the count again. Reminders whose turn failed or was cut by a restart do not count, so there can be more.
- **Fishball sees every card of a large board, and a board read is much shorter.** It is now a list of titles and statuses, and Fishball
  opens a card when it needs the details. Before, DSH cut the middle out of a long read, so on a board of 90 cards the model
  never saw about 50 of them. A Project session's view of its tasks is no longer sent again when only a note changed.
- **Watchdog and the Consultant are removed.** Sessions are no longer checked on a timer or stopped automatically when they
  drift from their purpose, and Fishball no longer asks a second model for advice. Instead, task sessions supervise their own work
  sessions and answer their low-risk requests; business decisions and high-risk requests come to you. Saved settings of both
  are ignored. If you installed either one separately, see the upgrade notes.

## Upgrade notes

- **Update the connector (`dsh-agent-connector`) in every linked DSH too, also on other machines.** Until you do, that DSH's
  permission requests can only be rejected, or released to that DSH, whatever their risk: the older connector does not say what
  a request does. No approval card appears, and nothing on the page names the connector as the reason. You only see that
  the task waits for you.
- **After an upgrade from 1.3.1, a model you chose only in Fishball's own setting is no longer used.** Fishball follows the
  default model of the DSH it runs in, which is `deepseek-flash` unless you changed it. To keep your earlier model, open
  Fishball, go to **Settings → Fishball → General** and choose it once under **DSH default model → Model** (in Chinese:
  **设置 → Fishball → 常规**, **DSH 默认模型 → 模型**). Until you choose a model, a Fishball without a DeepSeek key cannot
  run any turn, and the error asks for a DeepSeek key.

- A Project from before Project sessions has none until it is started, on the board or by the main chat; until then its
  workers' events wait. The main chat is told once when something waits.
- **A Project from 1.3.1 that was never started has no session yet.** Press it in the sidebar: its page opens with **Start with
  brief** and **Delete project** (「删除项目」). It cannot be archived before it is started, nor along with the Project above it.
- **Reminders set in 1.3.1 do not fire any more**, and nothing tells you so. Ask Fishball to set the ones you still need again; it now uses
  DSH's own schedules.
- A watch armed in 1.3.1 on a task without a session tells that task's Project session (the main chat for a Default task)
  when it fires.
- **Do not open an upgraded task board with an older version that still accepts it** (a development build from before script watches were
  removed). It takes a retired script watch for a card that only needs a new trigger, and that trigger would release the tasks that
  wait for it, though nothing showed the condition was met. To go back, stop Fishball and restore the backup of the board first.
- **You cannot go back to 1.3.1 after this version.** The task board, the card records and the main chat's log are in newer
  formats that 1.3.1 refuses, so neither Fishball nor the task board starts there; the files themselves are not damaged. Back
  up the whole DSH profile and data folder before you upgrade, and restore all of it together to go back.
- **Before you upgrade a staging or test installation (any development build), answer or skip every open approval card.** The upgrade ends such cards,
  and a task that is blocked on its own one can otherwise wait for ever. Published 1.3.1 has no such block.
- Permission requests for computer use now show only in the session that asks, never in Fishball.

- **If you installed Watchdog or the Consultant separately in a DSH profile, remove them:**
  `dsh plugin --profile <profile> remove dsh-connector-watchdog` and
  `dsh plugin --profile <profile> remove fishball-consultant`. A Watchdog left behind still loads but does nothing, whatever
  its settings say, and does not tell you so. Copies that came with the connector or Fishball need no action, nor does a
  Consultant you installed into the Fishball that runs inside DSH: the first start removes it.
