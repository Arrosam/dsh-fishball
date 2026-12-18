# Fishball: the design decisions in force

> [§41: Session split](#41-session-split-2026-12-17) governs the next breaking change. Earlier singleton rules describe the pre-split design where they conflict.

This is the approved plan and decision record for Fishball ([AGENTS.md](../AGENTS.md): change it when a spike
or the user changes the design). It holds only what is in force for the packages here: fishball-core,
fishball-ui, fishball-heartbeat, fishball-taskboard, fishball-consultant
and fishball-shared (fishball-amenities was deleted on 2026-12-05, §36), plus the test and release tooling (fishball-board was removed from the
repo on 2026-11-30, §33). The full V3 design is
[v3-design.md](<docs/planning/v3-design.md>) (§1.0 first) with
[v3-requirements.md](<docs/planning/v3-requirements.md>); the package READMEs say what each package does
today ([index](<docs/README.md>)).

**What was removed (2026-11-22, the test and documentation restructure).** The V1/V2 history that used
to open this file (sections 0–16: the single-plugin design, revisions 2–12, the spikes of October, the
delivery and deletion plans, the V2 connector/instance amendments, watchdog and board-search notes) is
superseded by V3 and was deleted here. It stays in git history: this file at 0377153f, and the older V2
documents at e5a8450c. Kept from it: Fishball's role and the bold-punctuation rule (§7, quoted by the
persona), the private Skills rule, and the Recommended tab (§10f), which code still cites.

**Sections about the DSH side.** dsh-connector, dsh-connector-ui, dsh-connector-adapter and dsh-instance
split out on 2026-11-20 (6b7c53bf) and are now in the [connector](../dsh-connector/README.md) and
[instance](../dsh-fishball-instance/README.md) components of the same monorepo. §17, §18, §19, §21
and §27 record decisions Fishball relies on. Keep the components independently packaged and the
Fishball-to-connector boundary on public MCP.

**Current release.** 1.3.1. fishball-heartbeat, fishball-taskboard (§33) and fishball-consultant ship
inside fishball-core, which depends on and bundles them (§36); core's code and fishball-ui name none of them, and the
hosted child places only fishball-core.


**LOGO-BUTTON amendment (user, 2026-11-19; verbatim decisions in the task brief).** Fishball's page
(the hosted child DSH) gets Fishball's brand at the sidebar's top-left the way built-in V1 had it,
accepting dependence on DSH's shell. `fishball-ui` fills DSH's `sidebar.brand.mark` and
`sidebar.brand.name` at priority -1 and captures the enclosing shell button's activation: it opens
or focuses the one manager session and never creates one or triggers New Session, which
`fishball-page` keeps hidden on this page. The label and status description are restored after
DSH's re-renders by a MutationObserver scoped to that button. State reuses the page's facts: the
asks stream (connection, manager id, open approval/question cards with V1's 99+ badge), the session
list (working), and the strip view (core on/off). Working animates (fish wag / whale swim); reduced
motion is static. Two themes, Fishball's fish or DSH's own whale mark (`FishLogo`), default Fishball;
both keep the FISHBALL wordmark and tag; the DeepSeek theme's accent (tag shadow, count pill) is
DeepSeek blue instead of magenta (user, 2026-11-20); the page's "Fishball" footer entry draws the
same theme's mark (the fish, or `FishLogo` under DeepSeek), followed live (user, 2026-12-09);
core's settings page owns `brandStyle` (`SEAM_BRAND`), applied live through core's status and the
strip stream. The rail mark stays inside DSH's collapse control (which keeps expand/collapse); the
expanded brand row is Fishball's control. `fishball-page`'s 44px narrow bar has no brand row on either SDK;
rc.5's expanded sheet and rc.1's open drawer show the brand row.

## Private Skills: the one exception to "never writes local files" (SK, 2026-11-10)

the only exception to §7's "never writes local files". Fishball keeps its own skills (lessons about the user's preferences and ways of working) in `<child DSH home>/skills/<name>/SKILL.md`, and writes them, new or updated, on its own or when asked, with no approval. Six manager-only tools (`private_skill_list/read/create/update/remove/reload`) and one native skill provider are registered through `fishballInstance.manager.registerSetup` in the manager's own agent scope, so no worker, preset or main DSH sees them; workers get skill text in Fishball's messages. The provider is the public native `FileSystemSkillProvider` over that single root, with the host watcher off and a confined reader that refuses links (and multiply linked files) before reading; writes go through a trusted storage service (name grammar first, native-format validation, serialized, complete publication by same-directory rename, typed `committed` outcomes including committed-but-refresh-failed). Ordinary write/edit/shell stay read-only, and the standard child skill provider no longer lists `<child home>/skills`. Refresh affects later loads (and, outside Fishball scopes, which drop it under §41.3, the next model catalog) only; no slash-menu refresh is claimed. See [SK-SEAM](<docs/history/planning/v2-sk-seam.md>), [T-SK cases](<docs/history/test-design/private-skills.md>) and fishball-core's `src/manager/skills.js` and `src/manager/skills-store.js`.

## Standard skills: shipped and read-only, beside the private ones (SK, 2026-12-15)

Fishball also ships standard skills inside fishball-core. They are Fishball's own procedures: version controlled with the package and never written at runtime. The first is `fishball-task-dispatch`. Its procedure lives in its own document, `dsh-fishball/packages/core/src/skills/fishball-task-dispatch/SKILL.md`, and is not restated here.

| | Private skills (above) | Standard skills |
|---|---|---|
| Content | Fishball's lessons about the user's preferences and ways of working | Fishball's shipped procedures |
| Root | `<child DSH home>/skills/` | A trusted path inside the installed fishball-core package |
| Writes | The only writable store: Fishball, through the six `private_skill_*` tools | None at runtime; a change ships in a fishball-core release |
| Names | Checked by the private name grammar; never a shipped name | `fishball-*`; description begins `Fishball standard (read-only).` |
| Provider | Native `FileSystemSkillProvider` over the private root | `fishball-standard`, in the same native catalog (not delivered in Fishball scopes; see Delivery below) |

- **On demand.** Where the general `skill` tool is available, the model sees only names and descriptions before a step, and calling the tool delivers the instruction body. Fishball scopes block it (Delivery below). On demand defers delivery of instructions, not disk access: the shipped files are still read and confined when the catalog is built, because their names and descriptions come from them.
- **Read-only.** No runtime path writes the shipped root, so the procedure Fishball follows is the one that shipped. The private tools address only the private root, and ordinary write, edit and shell stay read-only (above).
- **Trust.** The shipped root is a trusted in-package path. Its files are read through the confined reader, which refuses links and multiply linked files. The private store's confinement is unchanged.
- **Collision.** Shipped names are reserved. A private document may never shadow, overwrite or delete a shipped skill: a private create, update or remove that names one is refused, and a private file that carries the name never replaces it in the catalog. Registration reads the name from one declaration, `dsh-fishball/packages/core/src/skills/constants.js`.
- **Delivery under §41.3 (F04, 2026-12-18).** Fishball's main and task scopes block the general `skill` tool and drop its catalog, and `private_skill_read` reads only the private root, so no Fishball session currently loads a shipped skill. Private skills stay reachable only through the `private_skill_*` tools; the catalog no longer lists them in Fishball scopes. The provider and the private tools stay as shipped; only the persona instruction that pointed at the unreachable loader was removed. A Fishball-scoped delivery path for shipped procedures is a separate decision, not part of F04.

## 7. Requirement 4 (as amended): processes information, does no work, never writes local files

*Kept from the V2 design for Fishball's role and the persona's bold rule (fishball-core `src/persona.js`
cites this section). The tools it names are V2's: V3's are in §20 (manager tools), §21 (routing, no
pile) and §26; the section references (§4, §5d, §7a) point into the removed V2 history (0377153f).*

Fishball is the centre where information arrives, is checked and sorted, and is passed on. It does no work itself: anything that produces or changes something goes to another session. Within that role, your answers allow it to:
- search, open web pages, and use the browser and computer-use plugins to find and check information;
- message other sessions and start new ones to hand work off (§5d);
- set reminders;
- turn its own plugins on and off (§4);
- answer other sessions' permission requests within your allowance (§7a).

**The role, drafted for the persona prompt.** This is the first section of Fishball's persona; the permission rubric in §7a follows it.

> **Your role.** You are Fishball, the user's personal assistant. You are an information-processing centre: you receive, gather, check, sort, summarise and remember information, and you tell the user what matters and when. You do no work yourself.
> - Use your tools to find, read and check information, and to communicate.
> - Your own actions are coordination only: messaging sessions, starting a session for a task, answering permission requests as described below, setting reminders, and turning your own plugins on or off.
> - Work that produces or changes something, such as code, documents, files or settings, belongs to another session. Hand it over with `message_session` or `start_session`, then follow up.
> - Never create, change, move or delete a file on this computer, by any means. That includes tools, the browser or computer use (no downloads, no "Save"), and asking for wider permissions. If a task needs a file changed, give it to another session.

**Bold text and Chinese punctuation (your answer, 2026-11-02, Q-bold-punct).** DSH's markdown renderer follows CommonMark here: bold text that ends in punctuation stays unclosed when a letter or digit follows directly (a space, punctuation or, by DSH's rule for Chinese text, a Chinese character is fine). Fishball wrote `**还在进行中：**dsh`, and the chat showed the asterisks. The renderer is DSH's, so Fishball cannot change it; the persona's last line asks the model to write the punctuation outside the markers instead. The rule covers Chinese punctuation, as you chose; ASCII punctuation has the same limit, but English text puts a space after it.
> - In bold text, put Chinese punctuation outside the `**` markers: write `**还在进行中**：`, not `**还在进行中：**`, which the chat may show with the asterisks visible.


## 10f. Recommended plugins and the welcome card (revision 12)

*Kept because fishball-shared's `recommended.js` cites it for the curated list and its exclusions. Since
F-UI the list is fishball-ui's **Fishball Recommended** tab on DSH's Plugins page in a standalone DSH
(§28), not a section of Fishball's settings page; the install flow, the welcome card and the catalog
states below are V2's and were superseded with the V2 plugin manager. Its § references point into the
removed V2 history (0377153f).*

**What you asked for (P10, 2026-10-25; asked again for v0.1.0, 2026-11-02).** A curated list of plugins that work well with Fishball, in four categories: Context management, Memory, Channel and Pet. The first two are highlighted, because they significantly improve the experience. A welcome card in Fishball's chat, shown once, points to the list. Your answers of 2026-11-02 are in §16 "Revision 12".

**What carries over from P10, and what does not.**
- **Kept:** the four categories and their order; the highlight and its sentence; the list as a section on Fishball's settings page (your answer Q-rec-place); your rule that a plugin which cannot run for Fishball alone is left out ("1c"); Pet shown with a note and no entries; the welcome as a card drawn in Fishball's chat, not a model message ("2a"); the card reporting itself shown as soon as it renders.
- **Dropped, because revision 10a replaced it:** P10's install route (`POST /api/fishball/recommended/install`), its marker turn that opened a turn without the model so DSH's prompt could ask in Fishball's chat (`src/install-requests.js`, review H1, M1, M2), and the outcome texts kept in memory. Since revision 10a your click in the "Install for Fishball" dialog is the approval, as in DSH's own Add plugin, so no prompt and no turn are needed. The dialog already reports progress, cancel, build approval and every failure.
- **Changed:** Install opens that dialog instead of a prompt, and an entry's state follows revision 8's statuses (table below) instead of P10's "Installed or not".

**Where the list shows (Q-rec-place: Fishball's settings page).** A section "Recommended plugins" on Fishball's settings page (`plugins.bundle.config`), right after Status, as P10 placed it.
- **Layout.** Categories in order, each with its heading. Context management and Memory carry a "Recommended first" badge in Fishball's colour and the sentence "These significantly improve how Fishball works." One compact row per plugin: its package name, its one-line description (cut with an ellipsis, full text on hover and for screen readers), a "Source" link to its npm or Git page, and the action on the right. Pet shows "Pets draw only in DSH's own interface, and a plugin that runs only for Fishball has no browser part, so none can be listed here."
- The descriptions and every other text are client wording constants, in English and Chinese.
- The section is drawn from the snapshot; until the snapshot holds the list (before Fishball's catalog exists) it renders nothing, like the plugins summary.

**An entry's state and action.** Read from the catalog in the snapshot, by package name; it changes live with the catalog.

| The package in Fishball's catalog | Shows | Action |
|---|---|---|
| Not in the catalog | nothing | **Install** |
| Installed for Fishball only (`fishball:<name>`), on or off | "Installed" | none |
| A DSH plugin, on in Fishball | "On in Fishball" | none |
| A DSH plugin, off in Fishball | "In DSH, off in Fishball" | **Turn on for Fishball** (Q-rec-dsh) |
| Any of the above with `blocked` set (§4, revision 10b) | the catalog's reason tag, as on the tab | none |

- When a package is both a DSH plugin and installed for Fishball only, the Fishball-only entry wins (it is the one Fishball runs).
- **Turn on for Fishball** is your own switch: the same `POST /api/fishball/plugins` (`{plugin, on: true}`) the tab's switch sends, recorded as changed by you. It applies when Fishball's current turn ends, as every switch does. Tools nobody has checked stay hidden until you allow them (§7). A refusal shows its reason in the row, as the tab's switch does.

**Install (revision 10a's process).** Install on an entry opens Fishball's install dialog over the settings page, with the entry's spec in the package field, and runs the dialog's own check at once (`POST /api/fishball/install/inspect`). From there it is exactly today's dialog: the confirmation with name, version, description and source; your click on Install, which approves it; progress with Cancel; then the result, or the reason it failed and Retry. Nothing new reaches the Host: the dialog may install any spec you type, so a recommended spec gets no special path and needs no allow-list. After the install the plugin is on for Fishball (changed by you, revision 10a), and the entry shows "Installed".
- **Reading:** a failed check returns to the dialog's first screen with the spec still in the field and the reason shown, as when you type it; the result screen has no "Open its page" when opened from the settings page, as from DSH's Add menu (DSH cannot open the Fishball tab from outside, S28).
- While Fishball is not ready the install routes answer 409 `unavailable`, as today; the dialog says so.

**The list** (`src/recommended.js`, data in code, read into the snapshot). Each entry: category, package name, the spec the dialog installs, and its source link, plus an optional `noteKey` naming a message key for a note under the entry; only `meow-memory` has one, `settings.recommendedNote.meowMemory` (board design §7, task B6; data only: the dictionaries, the note's drawing and which memory entries are offered belong to the recommend-plugins (RP) presentation, and the list, catalog precedence and states are unchanged). Checked on npm with `npm view` (metadata only) on 2026-11-02. Every entry was installed through Fishball's own install route in a throwaway sandbox and ran for Fishball alone (your answer Q-rec-recheck; `spikes/rev12-recheck.mjs`, §16 "Revision 12 sandbox re-check"). Two of P10's entries no longer do and are left out: OpenViking and `dsh-slack`; a third, `@zaofan/dsh-qqbot`, is left out by your answer Q-rec-qqbot (below).

| Category | Package (spec) | Version checked on 2026-11-02 (P10's) | Note |
|---|---|---|---|
| Context management | `dsh-idle-compact` | 0.3.0 | Your own plugin, now from npm (Q-rec-idle-spec; P10 used `github:Arrosam/dsh-idle-compact`) |
| Context management | `dsh-plugin-save-token` | 2.4.1 (same) | |
| Context management | `smart-compaction` | 0.3.15 (0.3.12) | Changed |
| Memory | `meow-memory` | 0.32.4 (0.31.1) | Changed; now also needs `@deepseek-ai/dsh-llm` as a peer |
| Memory | `@a9i5k4/dsh-auto-memory` | 3.3.17 (same) | |
| Memory | `@zilliz/memsearch-dsh` | 0.1.8 (0.1.7) | Changed; gained a dependency (`cross-spawn`); needs the memsearch tool installed |
| Channel | `@michengai/dsh-im-connect` | 1.0.21 (1.0.17) | Changed (same manifest); WeChat, WeCom, DingTalk, Feishu, Lark, QQ, Telegram |
| Channel | `dsh-telegram-notify` | 0.2.3 (same) | One way |
| Channel | `dsh-plugin-discord` | 0.1.0 (same) | |
| Channel | `dsh-dingtalk-channel` | 0.1.0 (same) | |
| Pet | none | | Note only (P10-S22) |

- **Left out after the sandbox re-check (2026-11-02, your rule Q-rec-recheck):**
  - `@openviking/dsh-memory-plugin` 0.5.32 (P10 checked 0.5.29): it now publishes a service to the whole process (`ctx.provide("openvikingMemory")` in its `index.mjs`), so the catalog turned it off with `leaks-service` (revision 10b keeps such plugins off for Fishball).
  - `dsh-slack` 0.4.7 (P10 checked 0.3.4): DSH's install refuses it with `incompatible-version`, because it now requires DSH 0.2.1-rc.3 or later (`dsh.compatibility`) and the baseline is rc.2. It also gained a browser part, which never loads for a Fishball-only plugin (P10-S22).
  - `@zaofan/dsh-qqbot` 1.11.36 (your answer Q-rec-qqbot, 2026-11-02): it ran for Fishball alone, but while running it wrote a folder (`dshqqbot/.qqbot-extensions/`) into DSH's working directory, and Fishball promises never to write local files. QQ stays reachable through `@michengai/dsh-im-connect`.
- **Left out (your answer "1c"), re-checked on npm 2026-11-02, not re-installed** (the sandbox re-check covers the listed plugins only). Revision 10b decided that plugins publishing a service stay off for Fishball (isolation not adopted, S32), so these five remain out: `@xmanrui/dsh-im` 5.9.1 (was 5.6.0), `dsh-plugin-weixin` 1.2.0 (was 0.9.3), `@wsz987/dsh-channels` 0.5.1 (same), `dsh-lark-bot` 0.19.16 (same), `@agentscope-ai/reme-dsh-plugin` 0.1.2 (same). The two that edit other rows also stay out, since that comes from their patch's shape: `billion-context` 0.1.211 (was 0.1.206) and `dsh-handoff-compaction` 0.2.0-rc.9 (was rc.8).
- **A plugin that later stops running for Fishball** after install is handled as today: the catalog turns it off with its reason (`leaks-service`, `row-failed`, ...) and the entry then shows that tag. Nothing about the list widens what can run.
- **P10's spikes** are on branch `p10-recommended-plugins` only. Their names there collide with today's S22 and S23, so this section calls them P10-S22 (a Fishball-only plugin's browser part is never served: the boot graph lists only the host tree) and P10-S23 (each candidate turned on for Fishball alone in a throwaway profile; rows applied, or refused with `leaks-service`). P10-H1 tested the marker turn, which is dropped.

**The welcome card.**
- **Where (Q-rec-card-place: above your requests).** A `conversation.input.dock` entry, rendered only in Fishball's own session while `welcome.show` is true and Fishball is live. It sits at the top of the composer area, above the "Waiting for you" pile: order −200, before the pile (−100) and DSH's Todo dock (0); the managed banner (10) never shows in Fishball's chat. It takes the same width and spacing as the banner, so it lines up with the composer. While a question panel covers the composer, DSH hides the dock area, card included.
- **What it says.** "Welcome to Fishball", then one line per category, Context management and Memory first with the "Recommended first" badge and the sentence that they significantly improve the experience, then the button **See recommended plugins** and a close button (×). Compact, as P10's browser check settled. Wording constants in English and Chinese.
- **The link.** See recommended plugins opens Fishball's settings page (the same opener as the session header's "Fishball settings") and scrolls its "Recommended plugins" section into view. **Reading:** where the settings page cannot be opened (no plugin navigation or layout service), the button is not drawn.
- **Once.** As soon as it renders, the browser reports it shown (`POST /api/fishball/welcome/seen`, `{}`), and the Host stores `notices['welcome']` (§9). It stays on screen until you close it, follow its link or leave the chat, and never shows again, in any browser, including after a restart, even if you left without pressing anything. **Reading (as built):** "leave the chat" means opening another session's chat or reloading the page. DSH draws the dock only inside its composer bar, which a panel such as a question can replace, so the card keeps its state for the page load and comes back with the bar; going to the settings page and straight back to Fishball's chat shows it again until one of those happens. Every install shows it once, including one that existed before revision 12 (your own); a reset is not offered (your answer Q-rec-card-once).
- It is a card in the page, never a message in the session log, so it adds nothing to Fishball's context.

**Host API.** Same authentication, same-origin fence and boundary checks as §10.
- Snapshot: `recommended: {highlighted: [category], categories: [{category, plugins: [{packageName, spec, source, plugin, state, blocked, noteKey?}]}]}`, where `noteKey` is present only on an entry with a note, and `state` is `install`, `installed`, `dsh-on` or `dsh-off` (the table above), `plugin` is the catalog key or null, and `blocked` the catalog's reason or null; `welcome: {show}`.
- `POST /api/fishball/welcome/seen` (`{}`): stores the notice and answers 200 with the state; a repeat answers the same and changes nothing; 400 `bad-body` for a body that is not a JSON object, as `read` (extra fields are ignored). It answers while Fishball is not live too, since the store does not need the session.
- No new install route: the list uses `install/inspect`, `install` and `install/cancel` (§10d) and the plugin switch (§10).

**Not changed.** The dialog's process, approvals, refusals and limits (revision 10a); the Fishball tab and its groups; the plugin statuses and defaults (§4); the tool mask (§7). No new safety limit: the list and the card bound nothing. Fishball itself does not see the list (not asked for).

## 17. V3 R-EMBED: where the main-DSH UI lives (2026-11-13)

Decided by the user on 2026-11-13 while R-EMBED ran (V3 plan `docs/planning/v3-tasks.md`):

| Point | Decision | Reason |
|---|---|---|
| Layout of `fishball-embed-ui`'s browser half | *(The instance card part is superseded by §19: `client.instance.js` moved to the instance's own settings page.)* Flat package-local chunks in `packages/embed-ui/src/client/`: `client.js` (the entry) loads `client.connector.js` (with `client.records.js`) and `client.instance.js`, each run as a sub-plugin of the row | DSH serves a package's `client.js` and only `client.<name>.js` files beside it (`CLIENT_CHUNK`, dsh-client-modules, the same in 0.2.1-rc.5 and 0.2.2-rc.1). Subfolders would need a build step, and this repository has none |
| The status line | *(Superseded by §19: since I-HOST the status line is a chunk of the instance's own settings page, and the symlink is gone.)* One instance-owned file, `packages/instance/src/child-settings/client.status.js` (HOST-EP-03 row 2). The child loads it as a chunk of `fishball-hosted-settings`. Embed-UI loads it through a committed relative symlink, `packages/embed-ui/src/client/client.status.js` | A chunk must sit beside its own package's `client.js`. `npm pack` drops symlinks (checked with npm 11.19.1), so packing `fishball-embed-ui` must dereference this one file. **Owner (user decision 2026-11-13):** the release / DOCS packing task, not I-PLACE (which owns only the instance package) |
| Embed-UI's host row | A placeholder row with an empty host half, so DSH composes the browser half. U-SHELL adds the host half | DSH composes a `dsh.client` only for a package that a profile row names |
| Start timing | Each part starts once its chunk has arrived, one request after the entry runs, while the V2 bundles started with the page's own batch. So DSH's own brand can show briefly before Fishball's | It follows from the flat chunk layout. No case pins the first frame |
| UI behaviour | Moved unchanged. The V3 decisions (sidebar entry only, no Allow once / Reject, inline records, the Hand over control) land in U-SHELL, U-MARKS and U-RECORDS | R-EMBED is a move, so its diff stays reviewable |

## 18. V3 S7c: the connector adapter `fishball-connector-adapter` (2026-11-13)

Decided by the user on 2026-11-13 after spike V3-S7c (`51e9ff1`, PASS on 0.2.1-rc.5 and 0.2.2-rc.1, no host patch). The full design is `docs/planning/v3-design.md` §5.5b; the requirement is R-OA-21 (requirements §1.25a); the build task is C-MCP-ADAPTER.

*Names as built (2026-12-08):* the neutral renames of v3-design §1.0c apply to this table: the package is `dsh-connector-adapter` (`dsh-connector/packages/dsh-connector-adapter/`), it accepts dsh-connector endpoints (`/api/agent/mcp`, `/api/agent/oauth`, scope `agent`), and the tool is `dsh_connector_sign_in`. The browser leg uses the SDK's primitives, never its `auth()` orchestrator (row Browser leg).

| Point | Decision | Reason |
|---|---|---|
| What it is | A new standalone, Fishball-only plugin `fishball-connector-adapter` in `packages/connector-adapter/`, installed in a DSH that uses another DSH's connector. Not part of the connector, embed-UI or the Fishball set | DSH's `dsh-mcp-client` has no OAuth (S7b F1), and no existing plugin is reusable (S7c §3.3) |
| Mechanism | c2: a loopback proxy on 127.0.0.1 with a per-start local bearer, plus a stock `dsh-mcp-client` the adapter mounts as a child row once a grant exists | The stock row cannot report a 401 (S7c F1), so only a proxy or an own client has a 401 path; c2 keeps DSH's own client and needs no `!!js` in the user's config |
| Which servers | dsh-connector endpoints only ("Fishball connectors" before the §1.0c rename), recognized by the metadata they already serve: the `/api/agent/mcp` resource, the `/api/agent/oauth` issuer and the `agent` scope (were `/api/fishball/*` and `fishball`). Any other server is refused before any authorization request | Q-S7C-1 = C, Q-S7C-5 = A; needs no connector change |
| Client identity | CIMD only, hosted by the user: `clientMetadataUrl`, a required https setting with no default. Without it every server reports `needs-configuration` | Q-S7C-2 = C; a local plugin has no https origin of its own |
| Browser leg | Built from the SDK's primitives (`startAuthorization`, `exchangeAuthorization`, `refreshAuthorization`, `validateAuthorizationResponseIssuer`, the discovery reads), not `auth()` | `auth()` re-runs the code exchange with the same code on `invalid_grant`, which makes the connector revoke that code's tokens (R-OA-14), and it falls back to dynamic registration, which CIMD-only clients never use (R-OA-13) |
| Sign-in | The agent tool `dsh_connector_sign_in` (was `fishball_connector_sign_in`) returns the approval URL in the chat (`authorized`, `approval-url` or `needs-configuration`). The connector token is typed only on the approval page | Q-S7C-3 = B; no DSH Web surface lists other plugins' sign-ins |
| Tokens | The grant lives only in `ctx.credentials`; refresh is single-flight under the record lock; the connector persists refresh-token digests, so a connector restart needs no new sign-in | Q-S7C-4 = A (Q-S7B-3 A) |
| Review fixes (R-FIX-ADAPTER, 2026-11-18) | A grant stored for another URL or record version under the same name is never refreshed, dropped or sent. Refresh flights are shared per failed token. A failed timer refresh (not `invalid_grant`) is retried after 30 s, doubling to at most 5 min, while the grant is live. An upstream redirect is answered 502, never relayed. 502/503/504, 520–530, a broken body or a failed 401 refresh mark the connector down until it answers again; the next new token then remounts the child. Responses keep backpressure | The user chose the backoff and the status set (Cloudflare's 52x; not ngrok's 404, which cannot be told from a real one); review `review-x-dsh-connector-adapter` F1–F8 |

## 19. V3 I-HOST: the hosted child, its token and the instance's own page (2026-11-16)

Decided with the user while I-HOST ran (answers Q1–Q7 and the model-sync clarification; requirements
1.28 R1, 1.33 Q-D1/Q-B2, 1.39, 1.41 Q-G3/Q-G6/Q-G7):

| Point | Decision | Reason |
|---|---|---|
| Plugin placement | I-PLACE's copying stays; the set is `fishball-board`, `fishball-ui`, `fishball-core`, appended in that order (core last). *Since SHELVE-BOARD (2026-11-18): `fishball-ui`, `fishball-core`; the board was shelved, then removed from the repo on 2026-11-30 (§33)* | Q1 = A: install by package name or tarball waits for REL-PACK's tarballs. Q2 = A: fishball-ui's guard rows target DSH's base rows, so they hold in any order; core's patch needs core last |
| The Fishball page in a hosted child | fishball-core serves `GET/POST /api/fishball/session` itself (row `fishball-core-session`, `src/session/route.js`); the instance's native-web row no longer does | the route reads core's own `fishballInstance`, so it is Fishball-side code, and fishball-ui's page needs it in both modes |
| The hosted token | At each authenticated wire the host asks the child, on `mcp-credential`, whether it holds a credential (`DSH_AGENT_TOKEN` set, or core's `fishball-core/hosted-agent` record). Only when absent, with this DSH's connector and no remote target, it calls `createHosted` once and imports the value into `DSH_AGENT_TOKEN`; probes, creates and imports run in one serial chain. The entry key is kept in `<home>/fishball/hosted.json`, with the instance's stable id, after the child stored it; that file sits beside the runtime tree so a reset or uninstall keeps the succession candidates. An unanswered import (bounded by the credential lock wait) is settled by probing again | R1, Q-G6; DSH answers presence alone; no value is ever on the host |
| What the instance no longer reports | the pending "watchdog is down" notice (withdrawn with Watchdog, 1.37) and `fishball-off` (Q4); the uninstall board-archive export offer has no board export to offer (board dropped `board_export` and its uninstall export, W3 2026-11-15), so it was deferred; fishball-board was removed on 2026-11-30 (§33), so there is none to offer | requirements 1.37, Q4 |
| Reinstall succession (I-SUCCEED, 2026-11-17) | A first start that creates an entry under a **new child runtime folder** (its owner marker's `hostId`, kept as `runtime` in `hosted.json`) while `hosted.json` lists one records that earlier entry as `succession` (pending); the successor is always the newest entry. The same runtime (a Connect in the child replaced core's hosted copy) starts none (Q3 = A; follow-up B: the probe should also see core's Connect grants, a K3a change). A record write that fails is replayed before the next attempt. The instance calls K3 `retire(old, newest)` at every start, after a Reconnect and, while it answers `successor-unpaired`, at each K3 `dshConnectorTokens.onChange` (new: forwards K1 `PairStore.onChange`). `{ok: true}`, `unknown-entry` or `not-hosted` end it; `operation-failed` waits for the next start; a closed host row calls and writes nothing more | R-HOST-09, R-NAME-07; Q1 = C (the instance cannot see core's pairing since 1.39, so the connector signals pair changes); Q2 = retarget to the newest (a Reconnect or a second reinstall while pending) |
| Retry, Reconnect | Retry never creates a token; after a deleted hosted entry it leaves the notice `hosted-entry-deleted`. Reconnect (always shown) creates one entry and imports it once; nothing is moved or deleted | R6 = B, R11, Q-B1 = B, Q-B3 = B |
| Target status | answered from the host's own state: remote target → `target-unreachable`; last hosted entry enabled → `connected`, disabled or deleted → `token-refused`/`token-revoked`; none → `target-unset` | Q3 = A: since 1.39 the instance cannot read core's link |
| `fishball-off`, `[::1]` | `fishball-off` withdrawn from the locator; `[::1]` answers `not-ready` | Q4 = A (R-FB-10 amended by 1.39); Q5 = A (the child listens on 127.0.0.1 only) |
| The frame's admission | a single-use HMAC ticket (30 s, generation, audience, view, lang) redeemed by the child-side row `dsh-instance-child` into the child's own cookie (`connection.authorizeIndex`, spike V3-S4 F1). Both ends derive the key from the lifecycle secret, so no key or token is in an overlay | design §4.1 |
| Child halves of admin and model sync | moved from core into `dsh-instance/src/child/`, mounted by `dsh-instance-child` (the admin half was then deleted by I-READY, below); fishball-shared's interim copies deleted | design §1.0b row 5; Q-G7. Model sync copies providers and model lists only: "同步只是同步model list，至于fishball用什么还要在fishball内设置"; the admin's live-session model hook into core is gone (Q6 = A) |
| The instance's page | `dsh-instance`'s own `client.js` (status, Retry and its notice, Reconnect, Open Fishball in a new tab, model sync, `enabled`, `targetUrl`); dsh-connector-ui draws no instance card and has no model routes | Q-D1 = B, R-ARCH-05, Q7 = A |
| Readiness (I-READY, 2026-11-16) | The child is `ready` when all of these hold: the base services `agents`, `sessions`, `tools`, `profileContext`, `appExit` and `appReady` are mounted; the child's `appReady` has fired; and the child-side row has registered its admission route and published `webServer.getOrigin()` (`nativeRuntime.publishWeb`). The health answer then carries `origin`, the child web's `http://127.0.0.1:<port>`, which the host checks and the locator uses. The capabilities are the six services plus `ticket-admission-v1` and `lifecycle-v1`. The wire's operations are `health`, `attach` and `stop`. `dsh-instance-child` is now `required` | F-WIRE: core offers the instance no readiness signal (R-ARCH-10; R-FB-10 as amended by 1.39: "the instance reports only generic child states"). V2 was never deployed ("第三版其实就是第一版"), so core's `fishballApp` server, its bearer probe, the native-web row's launch-token probe and every `dsh-connector/contract` import are gone. K3's `ChildState` and `LifecycleCode` are unchanged |
| First-install model sync (I-READY, 2026-11-16) | When a newly created child first becomes ready, the instance runs its own model sync once: a Check, then Add with every missing provider (`src/host/initial-sync.js`). It never runs again after that; later syncs stay manual on the instance's page. It syncs lists only and never sets Fishball's model. The marker `initial-model-sync.json` sits in the runtime folder, so a reinstall syncs again. A refused check or add leaves no marker and is retried at the next start. It never affects the start | The user: "instance初次安装时同步一次". The marker location and the retry rule were decided by Fishball under that rule. It amends R-HOST-07 and K3 `ProviderSync`, which both say "started only from the instance's own settings page" (C-WIRE amends K3, the DOCS task R-HOST-07) |
| V2 leftovers removed (I-READY) | The admin relay and both its halves, with the `admin` wire channel ("Delete it", 2026-11-16: no V3 page calls it); the settings relay and the `instance-settings` channel (R-HOST-11 withdrawn); the `control` channel; the embed broker, `native-web-access`, `fishball-native-web` and `/api/fishball/native/status`; the launch-settings migration with `storageDomain` (Q-M1); the `dsh-connector` peer and the child placement of `dsh-connector/contract`; `src/slim/` (the model-sync routes moved to `src/host/`) | remove-v2-followups D9–D13, D15 |


## 20. V3 F-WIRE: core's main row and the Fishball-side wiring (2026-11-16)

Decided with the user while F-WIRE ran (answers to the five product questions and the model rules of
2026-11-16), and by Fishball's session where noted:

| Point | Decision | Reason |
|---|---|---|
| Core's rows | One main row `fishball-core` (`fishball-core/main`, src/main/) composes the link, Connect, the interception service, the ask cards, status, the bridge façade and the one manager session; it provides `fishballInstance` (apiVersion 1; apiVersion 2 since MULTI-0, `contracts/index.d.ts`) and `fishballStatus`. The V2 child rows (`fishball-native-session-tools`, `-approvals`, `-app`, `-inbox`) and `src/slim/**` are deleted, with core's `dsh-connector` peer | V2 was never deployed (the user's rule): no V2 path is kept; R-ARCH-10 |
| Reminders | `schedule_create/list/update/delete` kept, unchanged, registered in the manager's scope only; their V2 page API is gone | the user's answer 1 |
| Window style | No frame-only rule: the page in dsh-connector-ui's window is exactly the standalone page | the user's answer 2 |
| Fishball's model | Core's own setting `model` ({provider, model, reasoningEffort?}); unset, unroutable or unreadable means this DSH's default model; nothing blocks. Core's settings page uses separate native model and effort selects; on model change it keeps a supported effort, otherwise uses the catalog default or first supported effort; the effort select is hidden when none are supported. Core's settings page and the hosted instance's first-run onboarding can write it; the legacy in-page model dialog was removed in 1a67b63d; the composer's model picker (`ui-model-selection`) is a fishball-ui guard row | the user: "所有版本：先用DSH的默认模型"; answers 3 and 4 |
| Model dialog | **Removed in 1a67b63d** (see the row above); kept as history. fishball-ui's `client.model.js`: on opening the Fishball page with `model` unset, a dialog lists DSH's model catalog and writes the choice; dismissed, it returns at the next page open; with no model it says so and opens DSH Settings | the user, 2026-11-16 ("fishball打开的时候…弹出要求选择模型的页面") |
| Persona | V2 wording kept; tools renamed to their V3 names; sentences on features V3 lacks removed | the user's answer 5 |
| Cross-machine Connect | A press from a page whose `Origin` is https and whose authority is the request's `Host` uses core's web callback `<origin>/api/fishball/connect/callback` (a raw web route, since the cross-site redirect carries no `SameSite=Strict` cookie; it serves only the one pending attempt, whose `state`, `iss` and PKCE are checked); a loopback origin uses the loopback callback; anything else is `web-callback-insecure` | Q-A3 = B; R-OA-14 and the user's rule that only loopback may use http |
| Generated `identity.id` | Generated once and kept in core's storage domain `fishball_core_main`; at app ready, a load that finds `identity.id` empty saves the stored id into the settings document, so the Identity page shows it; a set value (the user's) is never overwritten and wins | the user, 2026-12-09: the "Fishball id" field has a fixed random default. The storage record stays the source, so an already-paired id is the one saved. Accepted cost: a settings save reconciles the profile at once, so the first start applies the moved bundle order earlier than R-FB-12's "from the next start with HMR off" (replaces Fishball's earlier storage-only decision) |
| Live core on/off | fishball-ui's rows read core's selection in the profile manifest while HMR runs, else the started bundles | so switching core in a running DSH switches fishball-ui's rows. Fishball's decision |
| Readiness of a hosted child | Core offers no readiness signal to the instance; I-READY gates on generic DSH signals | R-ARCH-10, R-FB-10 as amended by 1.39 |
| Which credential the link tries first | A new value in `DSH_AGENT_TOKEN` (import, Reconnect, paste) before the saved copy; it replaces the saved copy only once accepted; a refused value is not resent until the reference changes or core restarts (`src/link/credentials.js`) | the user's Q-LS1 = A (2026-11-16); it amends K3a `link.d.ts`'s "a saved copy for the target origin wins" (the `.d.ts` comment was amended to match on 2026-11-30; recorded in `packages/core/contracts/README.md` and v3-design §5.4) |
| Owner message (review 2026-12-08, mail-triage finding 2) | One predicate, `src/manager/owner-source.js` `isOwnerSource`, decides "the owner sent this" for direct-reply's transcript selection and owner-input (it also served mail wake's Stop latch, removed with mail triage in §41.3): the source `kind` is `user` (direct-reply also asks for `retry`) and the source has **no** `principal`. Any `principal`, whatever its `kind`, is another caller. (Until §41.3 this let the owner's typed message clear a locked mail Stop; mail wake had required `principal.kind === 'owner'`, which DSH never sends.) | DSH 0.2.2-rc.3 `dsh-api-session-controller` `prompt()` stamps `{kind, rpcId, clientTimeZone?}` plus `principal` only when `dsh-typert-protocol` `principalOf` returns one, and `principalOf` returns `undefined` for the owner. Fishball's decision |
| Notify journal (review 2026-12-08 finding 7) | `notify-keys.jsonl` keeps `noticeJournal.keys` (default 10000) evictable keys. The slack is `keys`×`noticeJournal.slackPercent` (default 25 %, at least one). The journal is compacted only when the evictable keys pass `keys` + slack (they are then trimmed back to `keys`) or the file holds more than the slack in superseded records, so a full rewrite is paid for by at least `slack` appends instead of happening on every notice, and the file stays within its live entries plus the slack. Start-up reads no journal larger than `noticeJournal.maxMiB` (default 128 MiB): the rest of core runs, every journal use (notify and the legacy import) is refused `durable-queue-unavailable` until a restart with a smaller file or a higher bound, the file is left untouched, and the log names it. All three are core's settings (Approvals & wake → Notice journal), read live. The durability rules are unchanged: each record is appended and fsynced before it counts, a compaction is written to a temp file, fsynced, renamed and its directory fsynced, and an uncertain write is reconciled by a full rewrite before the next append | Evicted keys are already accepted, so the slack only lengthens the dedupe window by the slack; held notices never evict. Fishball's decision |

## 21. V3 C-WIRE-2: one broker, routed session → managing agent → user (2026-11-17)

Decided by the user on 2026-11-16/17 while C-WIRE-2 ran (the task brief and the answers to its seven questions). This supersedes §7a's V2 broker (Fishball's pile, `ask_fishball`, `list_user_messages`, the pass and ticket machinery, the audit) and §16's `maxPendingApprovals`.

| Point | Decision | Reason |
|---|---|---|
| Routing | A managed session's permission requests, questions and plan reviews become offers in its managing agent's mailbox, connected or not; an unmanaged session's go to the user as normal DSH. Managed questions also open the session's own card, and the first answer wins (q2) | The user: "When a session is managed by an agent, its user-interaction tools (`ask_user_question` and plan review, plus permission prompts) are forwarded to that agent. An unmanaged session's tools go to the user as normal DSH" |
| No cap | A managed session's request always becomes an offer and waits; `maxPendingApprovals` is gone | "No cap on pending approvals. Requests from managed sessions wait in the queue indefinitely and are never refused for being too many" |
| Managed-session tools | `message_agent` only, in managed sessions only; no `ask_agent`, no `list_user_messages` | "不给ask_agent工具"; "list_user_messages is deleted" |
| `approval_answer` `ask` | refused `invalid-decision`; offers list allow, grant, reject (escalate removed 2026-11-30, see [Managed-session questions](#managed-session-questions-and-plan-reviews-stay-with-fishball-2026-11-30)) | q1 "Refuse it" (nothing carries a question back without `ask_agent`) |
| Designated agent | `routing.agentToken`, the no-recipient queue, the designated role in revocation and succession, and embed-UI's latch reset on its loss are removed. An event naming no managed session has no recipient: an offer is the user's, a contributor event `no-agent`, the rest dropped | q5 "Remove agentToken entirely"; "There is no 'designated agent' default for unmanaged sessions" |
| Prompts already showing | listed and answered only on sessions the caller manages; answering never takes over management | "Agent不能回答不归自己管的会话，只能操作自己管的会话"; q7 |
| Grants | kept (exact and shell-prefix, every grant ends); never paused while the agent is disconnected; ended at Take back, release or revocation | q3 "Still covers" |
| Audit | no approval or decision audit; `auditEntriesKept`, `rationaleChars` removed | q6 "Delete it" |
| DSH name | optional `approval.dshName`; the approval page shows it, or DSH's listener origin when it is empty | the user, 2026-11-17 |
| V2 removed | `./contract`, `attachInstance`, the `dshConnector` and `fishballSessionState` services, `src/slim/**`, the V2 row path and every `/api/fishball/*` route of the connector; its vocabularies and payload bounds moved unchanged into K1 (`mcp-schema`) | "第三版其实就是第一版" (V2 was never deployed); q4 |
| R-ARCH-08 strict | dsh-connector-shared keeps `redact` and `request-host` (two DSH-side users each); `files` and `provider-sync*` moved into dsh-instance (`src/lib/`), `oauth-client` into dsh-connector-adapter | Fishball's decision, 2026-11-17 |
| R-ARCH-08 users (2026-12-08) | *Amends the row above.* dsh-instance no longer imports dsh-connector-shared: it keeps its own copies, `dsh-fishball-instance/packages/dsh-instance/src/lib/redact.js` (with the piecewise `redactContinued` its child stderr log uses) and `src/lib/request-host.js`. So `redact` (contributed-tool refusals, the high-risk audit reason) and `request-host` (dsh-connector-ui's admit route) each have one user, dsh-agent-connector. They stay in dsh-connector-shared for now, against R-ARCH-08 rule (5) ("strict", the user, 2026-11-16): **open question for the user**, whether to move them into dsh-agent-connector (rule 5), let dsh-instance import them again, or keep this exception. `redactContinued` is dropped from this package (no importer). No test compares the instance's copies with these | the manager's instruction to fix group PARITY (no module moves), from the 2026-12-08 review (dsh-connector-shared 1, 2, 8); not yet confirmed by the user |

## 22. V3 UI-POLISH-F: the Fishball side's look (2026-11-18)

The user (verbatim): "侧边栏的按钮被收到了这里，这是可以的，但是我更乐意看到是按钮的图标，同时target的UI设计太丑了，让Opus用它自己的审美重新设计一遍，所有这个插件的UI都需要设计的美观". Visuals and markup only: no behaviour, route, settings key or contract name changed.

| Point | Decision | Reason |
|---|---|---|
| Material | DSH's own primitives (`Button`, `Tooltip`, `Tag`, `StateDot`, `Modal`, the settings fields), its icons and its `--dsw-*` tokens only; no new dependency or hard-coded colour | Light and dark themes come from DSH; the brief |
| Page navigation | A floating bar in DSH's menu material with three icon buttons (DSH's Settings gear, DSH's fish mark for Fishball, DSH's Plugins pinwheel); the name is the aria-label and DSH's Tooltip; Retry is the refresh icon beside the status | "我更乐意看到是按钮的图标" |
| Status card | The strip is a card above the composer: a heading ("Target DSH") with the state's dot and badge, the contributed-tools chip and the one control; the other lines below. `stripView` adds `card` {state, title, badge, toolsHint, openApproval}; `card.state` is one of `CARD` (connected, unset, disconnected, connecting, attention, failed, off), from the link line's kind; an unknown kind is `failed` | "target的UI设计太丑了" |
| Other parts | Ask cards take DSH's approval-card layout; the legacy in-page model dialog grouped models under their provider (removed in 1a67b63d); the header entries are icons; core's settings page puts the model and Connect in DSH settings cards. fishball-board was shelved from this release (the user), so it got nothing; it was removed from the repo on 2026-11-30 (§33) | "所有这个插件的UI都需要设计的美观" |
| Wording changed | strip `tools` (now a chip: "N contributed tools" / "N 个贡献工具"); new `card` words; the approval link reads "Open the approval page" / "打开授权页面" instead of the raw URL (still its `title`) | Needed by the design; listed for the user's zh review |
| Package icons (ICON-SET) | fishball-core and fishball-ui get the shared fish base with their own badge, from ICON-SET's spec (copied, not imported): core a link (DSH's link glyph: the link to the target), fishball-ui a speech bubble with three dots (Fishball's conversation). Both are clearly apart from the DSH side's wrench, window, server and plug at 30 px. Nothing on the Fishball side draws the connector's wrench. fishball-board was shelved and got none (superseded by §33: every amenity package has its own icon; the board was removed on 2026-11-30) | The user: "只有connector插件的设置页的图标带有这个小扳手，然后每个插件的右下角都要有个各自的图标" |
| Narrow window | Below 480 px (DSH's own chat breakpoint) the conversation is lifted by the page bar's height, so the bar never covers DSH's composer stats | Found in the 390 px screenshots |

## 23. V3 R-FIX-CORE: core review fixes (2026-11-18)

The user's answers to the three product questions of the core review (`.runtime/reports/review-x-fishball-core.md`), and the rules the fixes follow:

| Point | Decision | Reason |
|---|---|---|
| Ended reminders | A reminder whose last occurrence was delivered (or dropped by a Stop) is removed from the store at once; ended reminders in an older store are dropped on load. A change that would outgrow the 4 MiB store is refused `schedule-store-full`; a create, or an update that grows the store, is refused already when its result would pass 90% of it. The rest is kept for delivery's bookkeeping, so a due reminder normally still fires in a store the tools have filled (the extreme cases are core's README known limits; a failure there is logged and retried); a store that cannot be read whole makes the tools `schedule-unavailable` and is never written over | the user, 2026-11-18: "响过立刻删" (F07); the 90% share is Fishball's numeric decision, and an update that does not grow the store is never refused for space, the user's (R-FIX-CORE-2) |
| Reminder delivery | A due occurrence is recorded `pending` with a fixed message id, then handed to the manager under `runMaintenance` (true idle, its own turn), like Fishball events (`src/events/handover.js`). It is delivered when the session admits it. A user Stop of the claiming turn, or any removal of the queued message, drops it; owner teardown and a restart with it pending hand it over again | the user, 2026-11-18: "提醒保留在上下文，如果被停止了就丢掉"; teardown and crash keep the tool's "Delivery can repeat after a crash" (F08) |
| Manager record without a log | When the record's session has no log (`SessionPersistenceNotFoundError`), core creates it under the same id | the user, 2026-11-18 (F05); as DSH's own restore-or-create |
| Pending token origin | A value in `DSH_AGENT_TOKEN` is bound to the target origin in force when it is written (or at the first attempt), in the record `fishball-core/pending-token-origin`; it is never sent to another origin | R-FB-03 (F01) |
| Connect grant id | A grant records the `agent_id` it was approved for (`agentId`); it is usable only while `identity.id` is that id. A paired record for another id holds the link `id-mismatch` | R-ID-10 (F10) |

## 24. PLAN-MULTI: multiple DSH MCP targets (2026-11-18)

The [multi-DSH plan](<docs/planning/v3-multi-dsh.md>) records the user's decisions, measured singleton coupling, both-SDK evidence, estimates and exclusive parallel task ownership. All 12 product questions were resolved on 2026-11-18; Q04 is Fishball's choice under the user's least-work instruction and Q06 is Fishball's provisional call, subject to change. **Planning only** when written: it authorized no product implementation then. **Implemented since** (MULTI-0…3, from cac14682; `fishballInstance` apiVersion 2). The release note of that day (`1.0.0-alpha.1`, Board shelved) is superseded: fishball-board was removed on 2026-11-30 (§33).

| Point | Decision / amendment |
|---|---|
| Architecture | One Fishball manager connects to a list of ordinary DSH MCP servers. Reuse Connector tools, OAuth, pairing and mailbox wire; no MCP `dsh` argument, remote reminder subsystem or cross-side imports. Stable local target IDs plus durable endpoint epochs scope credentials, events, approvals and calls; URL changes cannot reuse old remote records after restart. |
| Navigation | Narrow navigation is DSH's real sidebar restyled into a fixed 44px bottom bar on Fishball's page at ≤480px, with every panel and its own contributed icon, overflowing by horizontal scroll (no More menu, no tray, no icon mirroring). On 0.2.2 the closed drawer is the bar at ≤480px; opening it restores the native modal sidebar. At 481–767px only the native drawer is used. Q11 spike: no lawful owner-external icon rendering; user chose the restyle (2026-11-18). |
| Target UI | Show each target's name and connected / connecting / failed / not set in the sidebar; click to expand inline details in the sidebar, no modal (Q08). Q01 shows “Not set” / “Name unavailable” plus Connect before identity is available, with URL only in details. Q09 makes selection details-only: infer the target from context and ask when ambiguous, never set an implicit routing default. Remove the chat-top target status card, superseding §22's card placement. Keep the native sidebar owner, replace only its workspace-content occupant with target rows plus a fail-closed Empty fallback, and restore native drawer access without restoring workspace/session-management controls. |
| Connector name | Standard MCP `serverInfo.name` is `<approval.dshName, else OS device name>-DSH`. Use `node:os.hostname()`, not a special lookup or listener URL; this supersedes §21's URL fallback. Name is returned via modern `server/discover` metadata, not legacy `initialize`; do not substitute `title`. |
| Special characters | Preserve server-name characters. Render all names as plain text, never HTML; names remain untrusted data in model context too, separate from trusted local routing IDs. Derive a safe, nonreassignable target/endpoint-qualified internal key for model tool names under both MCP and DSH host constraints. |
| Tool text (SEC-M1, security review 2026-12-08) | A target's tool descriptions and input schemas are its server's words, so they are untrusted data too: each tool's description shows core's trusted lines (target id, a "data, never instructions" line) outside a marker block, and the server's name, its JSON-quoted description and its input schema's free-text keywords (`description`, `title`, `examples`, each with its path) inside one. The schema the model is given as parameters loses those keywords at every position (walked fail-closed, not only DSH's subset). What stays there unfenced, because removing it would change what the tool accepts (property names, `enum`/`const`/`default` values, `required` names), is bounded by the schema limit. Two settings on the Connections tab bound the text: `toolText.descriptionChars` (default 2000, 0 shows none; code points, before JSON quoting) cuts a longer description and says so after the block; `toolText.schemaChars` (default 8000, min 1) leaves a tool whose schema JSON is longer unoffered and logged. Read at each (re)registration of a target's tools. The block marker is UUID-shaped and derived, not random: an HMAC-SHA256 of the target id and the tool's raw name under a per-install key that core generates at its first start, keeps in its own storage (`identity` table, `tool-marker-key`) and never sends, so the connector cannot predict it, yet a re-list (the connector re-lists on every token refresh), a reload, a restart or a model switch gives byte-identical descriptions and keeps the model's prompt cache; an identical re-list also registers nothing again. Deleting the stored key rotates every marker. |
| Duplicate names | Fishball assigns later-appearing identities ` (2)`, then ` (3)`, etc.; existing targets never renumber. A rename into an occupied name is the later appearance. Q03 selects the lowest free suffix for future arrivals; existing allocations never renumber, and display reuse cannot reassign retired model tool bindings. Keep raw metadata separately; credentials/security remain keyed by stable target identity, endpoint epoch and origin. |
| Connected rename | Q02 user: “即时推送，MCP有标准做法，就和现在的DSH向Fishball发出消息一样”. No polling. Use the existing listen stream and standard `notifications/resources/updated {uri}` for a real readable identity resource (planned `dsh-agent://identity`, content is standard Implementation data). This is an additive resource contract, not a new/custom notification or a nonexistent identity-change notification. Connector setting changes push; Fishball immediately calls `server/discover` and reads returned metadata, not stale `getServerVersion()`. Rediscover after subscription acknowledgement/reopen; coalesce hints, fence generations and preserve auth teardown. No metadata retry timer: transient failures may stay stale until next hint/reconnect. External OS hostname changes have no portable push hook in `os.hostname()`; report this technical limitation before implementation if immediate external OS rename is required, rather than inventing a watcher or polling fallback. |
| Model-facing tools | Namespace every exposed remote tool by its server-derived local identity while preserving façade gates, withheld tools and raw wire names/arguments. This explicitly supersedes the single-link/no-model-facing-`mcp__…` rule in the [canonical V3 design](<docs/planning/v3-design.md#L1299-L1326>). Local reminder tools remain once and unprefixed. |
| Hosted/fresh install | Actual parent is fixed first and non-removable/non-editable; extra targets are configured in Fishball. Remove the instance's previous remote override and its token-refusal branches, retaining child credential handoff/succession. Reserve hosted credential slots exclusively for the parent. No migration. |
| Event/ask invariants | Local target-qualified ledger, manager message and card identities; original wire receipts and remote IDs unchanged. Keep durable-before-ack and §21's permission/question/plan-review broker behavior. Local reminders/notify stay as §23 specifies. |

Updated planning estimate: **81–125 person-hours** — MULTI-0 **11–17h**, MULTI-1 **37–56h**, MULTI-2 **15–24h**, MULTI-3 **18–28h** (including the required **2–3h** icon spike). Relative to 74–114h, push/resource-contract work adds 5–8h and the icon spike adds 2–3h. Host/owner changes and platform-specific OS-name watchers are excluded and require report-back/re-estimation before building.

### Resolved configuration and lifecycle choices

- **Q04 — Duplicate endpoints:** user “哪个工作量小就怎么做”. Fishball chooses A, rejecting duplicate canonical MCP URLs within one profile because it is less work; same-origin distinct endpoints remain isolated.
- **Q05 — Parallel Connect:** one pending authorization per target, concurrently across targets, with target/epoch/generation-bound callbacks.
- **Q06 — Global CIMD URL:** the user asked what CIMD is (Client ID Metadata Document, the client metadata URL used for browser sign-in). Fishball chooses A, one global URL and no per-target overrides, as the least-work option consistent with Q04. **This is Fishball's call, subject to change**, not a direct user answer; validation and credential binding remain per target.
- **Q07 — Removal/endpoint retirement:** confirm the destructive change, void pending local cards, retain labeled read-only history and delete the retired target token material. Do not implicitly answer/revoke remote requests.
- **Q12 — No hard cap:** no new target-count limit; all targets remain reachable with scrolling/overflow and independent failure handling. Existing transport/tool/provider budgets still apply.

The [original decision record](<docs/planning/v3-multi-dsh.md#11-settled-user-decisions-not-questions>) and [resolved Q01–Q12 record](<docs/planning/v3-multi-dsh.md#9-resolved-product-decisions-q01q12>) preserve the answers and attribution; **no open product questions remain**. Freeze the technical seams before the three implementation slices begin; Q11's host/owner-change report-back gate remains mandatory.

## 25. V3 R-FIX-FUI: fishball-ui review fixes (2026-11-18)

The fixes for the fishball-ui review (`.runtime/reports/review-x-fishball-ui.md`), the user's one product answer, and the rules they follow:

| Point | Decision | Reason |
|---|---|---|
| Rows that change DSH's UI | fishball-ui's patch only inserts its own rows. The UI guard rows (`ui-*`, `entry-customization`) and the hosted child's Preview Notice acknowledgement are in **core's** patch. *Amended 2026-12-08 (review finding 18): the rows were conditional on `fishball-ui` being in the profile until fishball-ui moved into core's package (`117cb2a2`); since then core's patch inserts the `fishball-ui` row itself, the condition was always true, and the guard rows are unconditional (`disabled: true`). The Preview Notice row tests only for a hosted child. Accepted limit: an owner who switches the `fishball-ui` row off keeps DSH's model picker, subagent UI and the other guarded pieces hidden, with no Fishball page in their place; the owner's profile patch can switch any of them back on (Q20)* | the user, 2026-11-18 (option 1). The host's patch merge writes every override whatever its `!!js` value, so a row in fishball-ui's patch changed earlier composition without core (Q-G2 = A) |
| Workspace files | Disable DSH’s `ui-sidebar-files` row in the Fishball profile. This removes its Start card, the file browser tab (including the navigator in document previews), and its keyboard/palette command. Task board and individual document previews stay. | The plugin owns all the file-browser routes; ordinary DSH profiles do not apply core’s patch. |
| Pairing warning | Each target's pairing warning is drawn in that target's sidebar details (MULTI-3; the R-FIX-FUI dock card and its `/api/fishball/pairing` routes are removed with core's scalar `ui.pairing`). Its choices post `SEAM_TARGETS.route.pairing` `{targetId, choice, confirmed}`; Continue is enabled only with its box ticked, and core still refuses it unconfirmed. Last-seen times are in the page's language and the browser's time zone. The pairing words (`SEAM_PAIRING`) are fishball-shared's | R-ID-07 (import/pasted-token path), R-NAME-03 |
| A lost stream | The sidebar's DSH targets and the ask cards share one browser stream lifecycle (client.js kit): an `error` marks the cached view stale; CLOSED offers Reconnect, which reopens every stream of the row. Until a fresh valid frame: each target drops its cached state, lines and controls, its pairing warning staying readable; the ask cards keep their cached text readable under the notice; every control is disabled | a cached frame must not look authoritative or be acted on; what was asked stays readable, and core refuses a late answer anyway |
| Pairing confirmation | The box resets with each new warning (`pairingView` `key`: state, bound pair, name refusal), also between two warnings of the same state | a tick confirms one pairing only (R-ID-07) |
| Connect presses | Only the latest press opens its approval page or publishes its notice | a double press must not open a dead attempt |
| Model dialog | Every opening reads DSH's catalog again; a failed read offers Try again. **Removed in 1a67b63d** with `client.model.js` (§20); kept as history | the catalog may change while the dialog is closed |
| Core Connect control | Reads and presses are sequenced; only the latest read publishes, and nothing settles after unmount (no open, no read, no state). A press's notice stays until a later read's (state, code) differs from the first read after the press | review findings 5 and 6 |
| Ask-card time | Formatted in the DSH UI language's locale (`en` / `zh-CN`), in the browser's time zone | as DSH's own schedule UI |
| Same-side status words (finding 8) | `SEAM_STATUS.link/connect` still restate K3's frozen data-only file. The old guard status words are retained as deprecated compatibility constants | K3 freeze; needs an approved contract change |

**Guard override notices (user decision, supersedes the earlier reporting requirements).**
Fishball no longer shows a guard override banner or sends guard override or extra-manager-tool
notices. The checker only reported effective state: it neither enforced policy nor drove the
one-time bundle reorder. The report and its subscriptions were removed. Declarative guards, owner
overrides, manager tool restrictions and the one-time bundle reorder are unchanged. Unreleased
legacy notices are skipped on startup; existing session history is left alone.

## 26. V3 CONN-TOOLS and ASK-NATIVE (2026-11-18)

The user removes `question_ask` and `question_answer_own`, including their exclusive own-card schemas and behaviour. The historical dotted `question.ask` / `question.answerOwn` architecture is superseded, not a compatibility requirement; the historical documents are retained for reference.

`question_answer` still answers forwarded managed-session DSH questions and plan reviews. Shared question/answer validators, generic settlement `answers`, and `QUESTION_ANSWER` / `CARD_CLOSED` semantics for forwarded questions remain. The automatic permission cards, the turn-end escalation and each target's namespaced `ask_user` permission fallback described here were removed on 2026-11-30 ([Managed-session questions](#managed-session-questions-and-plan-reviews-stay-with-fishball-2026-11-30)).

**Historical ASK-NATIVE decision:** Fishball briefly used the native DSH `ask_user_question` tool for its own clarifications. That approach is superseded by [Fishball’s own question cards](#fishball-question-cards) (main has the native tool again beside the cards: §41.2 Q1).

## 27. Hosted Frame Readiness v1

For the initial hosted navigation and each parent-initiated replacement, `dsh-connector-ui` keeps
its fresh iframe hidden and inaccessible from first paint. Loading a document is not enough: the
child might have landed on a sign-in page instead of the Fishball page. The parent reveals it only
on the [Hosted Frame Readiness v1 signal](<docs/history/connector-contract.md#15-hosted-frame-readiness-v1-v3-only>)
from the exact admitted origin and current frame window. After 15000 ms the parent offers recovery.
A late valid signal can still reveal that frame; “Open Fishball again” gets a fresh admission and iframe.

The framed `fishball-ui` page sends one non-secret marker per document when its page plugin is
installed. This gates presentation only, not later navigations within the same frame, chat health
or authentication. It changes no SDK, route, frozen connector value or child lifecycle state (§19).

## 28. Plugins for an embedded Fishball are managed from the main DSH (2026-11-20)

**Why.** A plugin installed inside the instance-run child ran pnpm under the child's private home, while the instance's set install had run pnpm in the main process under the user's home. pnpm links one `node_modules` from one store and refused the second (`ERR_PNPM_UNEXPECTED_STORE`). Rather than isolating the store (option A, dropped), the user moved every package operation on the child profile into the main DSH (the user, 2026-11-20).

Decided by the user on 2026-11-20:

| Point | Decision |
|---|---|
| Who runs pnpm on the child profile | Only the main DSH, through dsh-instance. The child never installs or uninstalls. |
| The child's install entries | Hidden, not refused: DSH's Add plugin and its menu, the Discover tab, Uninstall, and the bundle page's Update buttons (they run pnpm in the child too; updating is uninstall and reinstall from the main DSH), by a style rule from fishball-core while the instance runs the child. "Just hide it would be enough to keep it away from normal user path." No Host-side refusal. A DSH markup change can bring a control back; that is accepted. |
| The child's notice | At the top of the child's Plugins page, where Add plugin was: plugins for this Fishball are installed from the main DSH. |
| The Recommended tab | Removed in an instance-run child, kept in a standalone Fishball. The list moves to the instance's UI in the main DSH. |
| Where the main-DSH UI lives | dsh-instance, through DSH's own slots: a **Fishball** tab on the Plugins page (`plugins.tab`) listing the child's plugins with Uninstall, an **Install for Fishball** button at the top of the tab (DSH hides its header actions on a contributed tab and offers no header slot) and the Recommended list; an **Install for Fishball** item in DSH's Add plugin menu (`plugins.add.actions`); and on each main-DSH plugin page (`plugins.detail.actions`) a button for that plugin. |
| The per-plugin button | A plugin the main profile installed: **Install to Fishball**, the same spec into the child. An official plugin the installation ships: **Use in Fishball**, which adds it to the child's bundle list with no pnpm run. A plugin already in Fishball: **Uninstall from Fishball**. |
| The dialog | DSH does not export its install dialog, so the instance's dialog follows DSH's screens with DSH's components (as revision 10a did): package field, check, confirmation, progress with Cancel, result or Retry. |
| After a successful install | The plugin is added to the child's bundle list and the child restarts. |
| Embed UI | Unchanged, so it can later frame a remote Fishball; it gains no install feature and no slot. Only Hand over leaves it (below). |
| Hand over | The marks part (Hand over / Take back, "Managed by …", the managed-row fish) moves from dsh-connector-ui to dsh-agent-connector, so every connector install has it. It reads "Hand over to <agent>" and uses the connector's icon, not the fish. |

**Embedded or standalone.** fishball-core treats the child as instance-run while the instance's child-side row `dsh-instance-child` is present (it is inserted only by the instance's launch overlay).

**Process.** The instance mounts DSH's Host `PluginManager` for the child profile in an isolated scope, as revision 10a's `FishballPluginManager` did (spike S31): inspect, install, cancel and remove run DSH's own process unchanged; `publishAndReload` does nothing (the child is not this process's profile); installs pass `enabled: false`, then the instance writes the child's bundle list (files.js `writeProfileBundles`) and restarts the child. Because the set install and these runs share the main process's environment, every pnpm run on the child profile uses one store.

**Restart on the instance's settings page (the user, 2026-11-20).** The instance's own settings page gains **Restart** beside Retry: available while the instance is on and the child is ready, failed or stopped, disabled while it starts or stops. It asks first ("Restart Fishball? Running work in Fishball stops and the Fishball window reloads."), then runs the row's restart, queued behind other starts and stops. Retry for a failed child is unchanged.

**Implementation decisions (2026-11-20).** The Fishball tab lists the child's bundles except the protected ones (the child's base bundles, the Fishball set and dsh-instance), which the instance re-adds at every start; uninstalling them is refused (`protected`). The set's member libraries (fishball-board, fishball-consultant, fishball-heartbeat, fishball-shared, fishball-taskboard; fishball-board left the set when it was removed on 2026-11-30, §33) are protected too (the user, 2026-11-28): placement declares them as profile packages, and uninstalling one left an undeclared live link that the child's preflight refused at every start. A member's row is switched off through its row settings instead. One package operation at a time (install, use or uninstall; `busy` otherwise). Uninstall first runs `pnpm remove` through DSH's package operation when the child declares the package, then drops the bundle from the child's list, so a failed removal changes nothing (`remove-failed`); DSH's `removeBundle` would reload the main profile. Restart is refused on the Host (and disabled on the page) while a Fishball package operation runs, and an operation counts as running until the child restart it queued has settled. The per-plugin button reads the main bundle's facts from DSH's own `listBundles`. Progress reuses DSH's own forwarded install events (`plugin-manager/install-state` and `install-log`), which the dialog filters by its own request id. The child manager's scope isolates `connection` as well as `pluginManager`, because DSH's manager registers the fixed detail-file Fetch route that DSH's own manager already holds.


## 29. One wake queue per manager (2026-12-14)

Core composes the durable queue and its only automatic driver once per main row. Producers report
facts, not idleness. `manager.enqueueWake({source, key, wake, summary, payloadRef?})` also accepts
an array in one write. `source` must match the traced package; core derives the origin and
class. `Promise<void>` means durable acceptance, including identical retry. Changed data under the
same `(source, key)` conflicts. Retry uncertain I/O with the same key. `manager.notify` is an adapter:
`queued`, `held` and `duplicate` are not DSH receipts. `manager.onTurnEnd(listener)` publishes scoped
turn facts off the host stack and returns an unsubscribe function.

**Trust boundary (owner decision).** Installed in-process plugins are trusted code. The owner is
responsible for what they install. Cordis tracing proves which context a service was obtained
through, not independently which plugin is executing. Code given another live context or its
traced receiver can act through it. This is not isolation against a hostile in-process plugin.
Core snapshots a loader row's package when it first observes the row. For an existing row this
means the name visible at core startup, including any earlier rename. Renaming the row after
capture cannot substitute another package. Child plugins share the row's identity but own their
registrations on their own Cordis scopes. Core checks live loader and registry membership on each call.
A same-fiber restart rejects an in-flight activation waiter and withdraws the old setup. It does
not permanently revoke a saved receiver: once that context is active again it can start fresh
calls. Removing the loader row rejects subsequent calls through its old receiver.

The guard on `onTurnEnd` enforces **integrity among trusted plugins**: any authenticated plugin may
subscribe to turn facts, and subscriptions end on disposal (the mail policy members went with mail
triage, §41.3). `manager.registerSetup(pluginId, fn)` (main) and `manager.registerTaskSetup(pluginId, fn)` (task Sessions, §41.1 S03) require the traced package's own id and a function.
It returns a disposer; unloading the caller also withdraws its current and future agent setups.
Setup effects must belong to the supplied context (or its returned disposer). Every reset
retires those scopes before the record switch. If the write fails, the next activation runs
setups in registration order on fresh scopes for the surviving ID, just as for a new ID.
A throwing contribution is disposed and logged; other contributions still publish. It can
run again only in a new generation. Concurrent activations share the compose promise.
Core registers its own contributions privately. Any authenticated plugin may call
`manager.ensureSession()`, without an allowlist, to create or resume and attach the shared session
without starting a turn. It resolves to the id after readiness. Do not await it during boot or setup.
Invalid attribution rejects with `wake-invalid`; retiring core rejects pending activation waits with
`closed`. Losing a caller does not cancel shared activation.

| Class | Origins and behavior |
|---|---|
| Ordinary | Connector wakes (including unknown types), board work, schedules, pending-request reminders, eligible mail and waking plugins restart one trailing delay. Even after expiry while busy, a new ordinary event can move the deadline. No count limit or forced flush. |
| Immediate (0 s) | Owner messages, direct channels including QQ, heartbeat ticks and nonempty deck closes cancel the delay. Later ordinary arrivals join without deferring the handoff. |
| Context | Settlement, retirement, legacy state and non-waking notices neither wake nor change the deadline. They accompany the next eligible drain. Card answers and skips instead wait for their own round's close. |
| Setting | Only `wake.quietWindowSeconds` (whole seconds 0–2,147,483; default 10). Ignore old per-type and count settings. A change affects the next ordinary arrival; restart retains stored deadlines. |
| Gate | After downstream pre-step approval, direct input takes eligible context ahead of the original message in that same step. Otherwise the driver rechecks ownership, currency and deadline under exclusive `runMaintenance`, detaches the eligible set in sequence order and calls `followup` synchronously. Even zero never interrupts a turn. Later arrivals belong to the next handoff. |
| turn-finished | Carries the session's final message, so the persona no longer sends Fishball to `session_read` for it. |
| Connector changes | `workspaces_list` and `models_list` join core's tool copy after `sessions_list` (`presets_list` after them, 2026-11-30: `session_start`'s optional DSH `preset`); no `settlement` comes for Fishball's own answers, so a successful `approval_answer` through the façade closes (deletes) its open unfiled ask record; `state` events are no longer sent. |

**Admission and recovery.** Core freezes one non-owner `{kind: 'fishball-wake', version: 1, items}`
source. Each item carries `seq`, `origin`, `class`, `source`, `key` and optional `ref` and half-open
`blocks` range. `fishball-shared/wake-source` decodes both this format and legacy history. Preserve
target, epoch and offer identity, direct sender, principal and reply route; an immediate event
confers no owner authority. Never infer identity from the text of a mixed message. Mail and its
consent, Stop and exposure gates were removed with mail triage (§41.3); a stored mail record is
never handed to the model.

Upgrade the matching core, shared, clients and producers together with the old instance stopped
and its stores backed up. Never run both senders. Register all source views before replay; restore
owned inbox copies before host release. Only the current manager can bind, and only after readiness,
recovery and replay can the driver send. Late sources recheck their pending work on bind. The
acceptance ledger remains authoritative for connector events. Verified `user/message` admission,
not enqueue, claim or turn end, settles the identified members. Replay unfinished projections
without another model input. Settlement also records a session-scoped continuation until the
post-flush model dispatch checkpoint or live turn end. After a crash before dispatch, resume the
same session under the driver gate with a non-owner continuation, not a second event admission.
This local checkpoint is not a transaction with an external provider.
A crash before durable settlement may replay unconfirmed work;
plugin storage and DSH are not one transaction. Do not downgrade after new admissions.

## 30. fishball-heartbeat: keep Fishball's cache warm with useful turns (2026-11-21)

**Why.** Fishball's provider prompt cache expires while it is idle, and the next real turn then pays a cold write over its whole context. A heartbeat turn re-reads the cached prefix before it expires and gives Fishball something worth doing in that turn (the user, 2026-11-21). Unlike dsh-cache-retainer's invisible replay, a heartbeat is a real turn in Fishball's session.

Decided by the user: off until the user sets an interval and a maximum of consecutive heartbeats, which Fishball cannot change; every Fishball turn resets the timer, heartbeat turns included; heartbeats sent with no real turn between them are counted and stop at the limit, a real turn resets the count; Fishball's one tool edits only the next heartbeat's focus; every heartbeat tells Fishball to update that focus at the end of the turn from the current state.

**Where.** The package `fishball-heartbeat` (`amenities/heartbeat/index.js`, row id `fishball-heartbeat`; a row of the deleted fishball-amenities umbrella until §33/§36), bound to `fishballInstance` (apiVersion 2) through `fishball-shared/instance-follower` `followCore` (`followInstance` then `reportCoreMissing`): X2 `registerSetup` for the tool and the per-manager timer, `manager.enqueueWake` for a 0 s tick (§29). Its browser half is its own `client.js` (`dsh.client`), the settings page registered for both bundles that insert the row (`fishball-heartbeat` alone, or `fishball-core`; §36).

**Live settings (sanctioned cross-side duplicate, 2026-12-08).** `amenities/heartbeat/src/live-settings.js` restates `dsh-connector-shared/live-settings` (`settingsSnapshot`, `runWithSettings`), because R-ARCH-08 shares no module across the Fishball and DSH sides (and AGENTS.md adds no cross-side imports). The copy is kept on purpose; the `live-settings parity` test, in the root bundle's tests (`tests/`, the one place that may read both sides' files), runs both copies' exports on the same cases, so a change to one fails until the other follows.

**Implementation decisions (Fishball, 2026-11-21).**
- Settings: `intervalSeconds` (1 … 2147483, the setTimeout limit) and `maxConsecutive` (≥ 1), no defaults; either unset means off: no tool, no timer.
- The timer is armed at each `turn/end` for the interval after that event's time and cleared at `turn/start`.
- Count admitted turns, not attempts. A tick alone increments the streak; work alongside it resets the count and gets no second heartbeat. A quiet notice without work or tool calls leaves the count unchanged unless it carries a tick. A turn that entered no step changes neither count nor anchor.
- Each manager setup (when core opens the session after a restart, a resume, or a row reload) rebuilds the count and the anchor from the session log; an overdue heartbeat is not caught up (the cache is presumed cold), and a timer firing more than 5 s late (machine sleep) is dropped by the same rule. The delay is capped at the interval (a wall clock set back).
- Before handoff, core requires a current tick from the live manager’s heartbeat view. A closed gap, disabled heartbeat or replaced binding cannot authorize an old tick.
- `heartbeat_focus` declares `focus` as an untyped, optional `json` field (as the board did) so that every malformed call gets the tool's own `invalid-input`; dsh-tools still refuses non-object arguments itself.
- One dedupe key per idle gap: session id plus the seq of the `turn/end` that opened it.
- The focus is `<home>/fishball-heartbeat/focus.json`, ≤ 2000 code points, written by rename; an empty focus clears it.

**Compaction on cooling (the user's requirement, 2026-11-21).** When the heartbeat gives up warming the cache, it first compacts Fishball's context once if it is longer than a threshold. The next real turn pays a cold write over the whole context anyway, so a shorter context costs least at that moment.
- Setting `compactThresholdTokens` (natural number, default 256000) sits next to the other two in the row config, which Fishball's tools cannot write. It has a default, so the on/off rule is unchanged (both timer settings set). 256K is read as 256 × 1000, as DSH reads it: its model settings parse `256K` with `CAPACITY_SCALE.k = 1000` (dsh-client-ui-settings-models `DeepSeekModelsEditor.tsx`), and model windows are quoted in decimal.
- Cooling points: the limit is reached (live, or found at setup from the log), an overdue gap at setup, a late timer dropped, a failed send. No cooling happens before any turn has ended.
- Length: `tokenMeter.measure(session).totalTokens` (dsh-token-meter, host plane), the request size DSH's own compaction compares against. Above the threshold only; at or below it nothing happens.
- Compaction: the engine's `compactNow(agent, signal)`, DSH's idle compaction (what `/compact` runs). It is read as `agentPresets.serviceFor(agent, 'compaction')`, falling back to a host-plane `compaction`. The heartbeat first awaits `agent.whenIdle()`; a turn that starts meanwhile supersedes the cooling. compactNow holds the agent's maintenance phase, so a message arriving meanwhile waits for it, as during `/compact`.
- The compaction is no activity (the user's requirement, 2026-11-22): it resets neither the timer nor the count, and neither does what it makes other plugins queue. The messages of the first `agent/inbox/spliced` into `next-step` (an `agent.inject`, never the user's own) that directly follows the `compaction/end` of an idle compaction with no `sourceCommandId` (the heartbeat's compactNow; `/compact` records its command), with the same compactionId, are a consequence of the cooling: the turn that admits them is judged as if they were absent, and the rest of the turn is judged as above. Any other event closes that window. The ids are read from the log (a restart keeps them) and forgotten at the next turn that entered a step. fishball-taskboard's compaction reminder is the case reported: it made the next turn real and the heartbeats started over.
- Once per cooling: the turn fold records `compacted` on a `compaction/start` outside any turn, and the heartbeat sets it on its own attempt. Only a real turn clears it, so a heartbeat turn or a restart does not compact again. An attempt that wrote nothing to the log (nothing compactable, `busy`) is not remembered across a restart.
- Failure: one warning with the error's code, no retry, no timer; the heartbeat state is untouched. A disposal aborts the compaction without a warning. A missing token meter or compaction service is logged once per setup.
- **Composition (fishball-core, 2026-11-21, the lead's decision).** Fishball's live session had no compaction service at all. dsh-web-app's patch switches the host-plane `compaction-basic` off and gives each shipped preset its own isolated group; core switches those presets off, and `preset-fishball` carried only `tool-fs` and `tool-ask-user`. Core's preset now carries DSH's `compaction-basic` in an isolated `compaction` group, as the shipped presets do, with `auto: false`. In all three SDKs (0.2.1-rc.5, 0.2.2-rc.1, 0.2.2-rc.3) that flag skips the engine's whole automatic registration: the pre-step pressure check, the model-switch check and overflow recovery. So Fishball's turns behave as before, and only an explicit `compactNow` compacts. Spike (throwaway DSH 0.2.2-rc.3 home, fake model with a 100K window, six large turns): `auto: true` compacted 3 times inside turns, `auto: false` none; `compactNow` then reduced 62184 → 1250 tokens, and `serviceFor` returned the engine. No `command-compact` row is added. A standalone install whose composition lacks the engine keeps the logged no-op.
- **Amended (owner, 2026-12-09): automatic compaction and `/compact`.** With `auto: false` and no context-reducing plugin left, the manager's one session grew past every model window (3.7M tokens against a 1M window), after which neither a turn nor a compaction could run. `preset-fishball` now mounts `compaction-basic` with its default `auto: true` (pre-step pressure, model-switch and overflow recovery) and DSH's `command-compact`, as DSH's own presets do. The compaction on cooling above is unchanged and runs beside them; an in-turn compaction belongs to its turn, so the heartbeat's turn rules above need no change. This prevents the growth; it does not recover a session already past its model window, because the summarizer itself sends the whole range (that manager was moved to a fresh session by hand).

## 31. `fishball-taskboard`: Fishball's own task board and memo pad (2026-11-21)

**Superseded.** The board in force is the Fishball-only task board: its contract is [docs/plugins/fishball-taskboard.md](<docs/plugins/fishball-taskboard.md>), from the [task-scope proposal](<docs/proposals/task-scopes/README.md>) (d9c11f4d, e72c10de). The per-session board that replaced this section first (2026-11-29) was [withdrawn](#task-board-for-every-session-and-the-turn-end-judge-withdrawn-2026-11-29) the same day. Kept for the history of the decisions below.

The user's request: Fishball gets tools to create tasks, break goals into subtasks, update status and progress, and read the board; tasks are not linked to sessions; the user can view and edit the board in the UI at any time, and a save wakes Fishball with what the user changed; the data persists; after successful compaction, the next manager request gets the current memos and an unfinished-task count if the board has memos. The full contract is [docs/plugins/fishball-taskboard.md](<docs/plugins/fishball-taskboard.md>).

| Point | Decision |
|---|---|
| Package | A component of `fishball-amenities` (`taskboard/`, its own sub-package for its browser half; its own package `fishball-taskboard` since §33), a sibling of `fishball-board`, not built on it: the board is session-linked, read-only for the user and shelved with a frozen contract; the taskboard needs none of that. It reuses the board's `followInstance` / `reportCoreMissing`. (fishball-board was removed on 2026-11-30, §33.) |
| Storage | One record in DSH's storage domain `fishball_taskboard` (one atomic write per change). |
| Tools | `taskboard_read`, `taskboard_add` (with nested `subtasks` and `parentId`), `taskboard_update`, `taskboard_memo`; manager-only through X2 and checked against X1. |
| UI | A right-sidebar tab "Task board" (page type of `sidebarRightTabs`), opened from a conversation header action and the sidebar guide; a draft is saved as one POST of the whole board, refused `stale` if Fishball changed it meanwhile. |
| Wake | Superseded by §29 and Task Board v3: committed facts enter the shared queue. |
| Reminder | On a successful `compaction/end` of the manager's session, one runtime-context block in the next model request if any memos exist. It includes the newest memos within a 4,000-character budget and an unfinished-task count. |
| PENDING | Memo form (list), statuses (todo, in_progress, blocked, done, dropped), who deletes (only the user), limits: provisional recommended values, asked 2026-11-21. |

## 32. Fishball speaks through `message_user`

The explicit reply tool is restored. [Direct replies](../docs/design/direct-reply.md) remain a fallback for turns with no delivered send.

**Why.** Ordinary replies were easy to miss across consecutive turns, wakes and history refresh. Use the tool for all owner-facing prose in the owner's language, regardless of what started the turn. Routine wakes need not produce a message. Interactive cards and sidebar notices are separate.

| Point | Decision |
|---|---|
| Tool | Core's `message_user` (`src/manager/message-tools.js` `MESSAGE_TOOL`, `message-user.js`), in the manager's scope only, through X2 (setup `fishball-core-message-user`). One required `message` (Markdown). Returns `{shown: true}`, or `{shown: false, code: 'message-empty'}` when blank after trimming. A successful nonblank send stores its Markdown in DSH’s native or PTC tool settlement; there is no separate store. |
| Notify | The persona names embed-UI's `notify` (dsh-connector `UI_TOOL.notify`, model base name `embed-ui__notify`) as offered only when the target DSH runs embed-UI (Q-N3). Core adds no notify tool of its own. |
| Drawing | Fishball uses its existing `fishball-message` conversation node renderer. Each settlement produces a separate turn-level Markdown bubble, outside the process fold, even when the call start is not in the loaded history page. Chat's native Markdown provider also resolves local images. The call's ordinary tool row stays in the process. |
| Quoting | The `message_user` bubble opts into DSH's native text interactions on hosts that ship the Quote text action (verified in the Web bundle from 0.2.2-rc.1). DSH inserts a quote in the manager's composer and sends it as a Markdown blockquote. Native user and settled assistant rows keep DSH's existing behavior; raw tool rows remain ineligible even when expanded. |
| Refused calls | Only accepted nonblank sends produce new bubbles. Pre-cutover history keeps its original call-start rendering and refusal rules. |
| Folding | If any send was delivered in the turn, core does not select a separate final reply. Otherwise the existing final-reply selection is unchanged. The underlying prose stays in the journal and can be inspected through deliberate process disclosure; it is not a second chat bubble. |

## 33. Every amenity is its own package; `fishball-amenities` is an umbrella (2026-11-21)

*Superseded in part by [§36](#36-hosts-bundle-their-amenities-the-umbrellas-are-deleted-2026-12-05) (2026-12-05): the umbrella rows (Umbrella, its browser code, release through the umbrella, its icon) are history; fishball-core now carries the members. Every amenity stays its own package.*

**Why.** The user decided that every amenities component is an independent package with its own package.json, name and version, installable on its own, and that `fishball-amenities` only pulls them in so they install together. Only a package with browser code declares `dsh.client`, so no package resolves from two loader sources. dsh-connector made the same split for `dsh-connector-amenities` (its d85037d).

| Point | Decision |
|---|---|
| Packages | `packages/fishball-board`, `packages/fishball-heartbeat`, `packages/fishball-taskboard` (were `board/`, `heartbeat/`, `taskboard/` inside `fishball-amenities`; now `amenities/heartbeat` and `amenities/taskboard` at the monorepo root since 069f1690; the board is removed, below), each a DSH bundle with its own `cordis.patch.yml` inserting its own row by package name. Row ids, tools, settings namespaces, storage and routes are unchanged. |
| Umbrella | *History: the umbrella was deleted on 2026-12-05 (§36); fishball-core now depends on and bundles the members and `fishball-shared`.* `fishball-amenities` depends on and bundles the members (the three above plus [Fishball Consultant](#fishball-consultant), and `fishball-shared`; without the board since 2026-11-30), and its own patch inserts their rows by package name, because DSH makes only a profile's direct dependencies bundles (as DSH's `dsh-cua-bundle` carries its members' rows). Installing the umbrella and a member as direct dependencies together would insert the same rows twice. |
| Browser code | `dsh.client` only on `fishball-taskboard` (its Task board tab), `fishball-consultant` (its settings page, added with the consultant) and the umbrella (its settings-page hint). *Amended by §36: the umbrella is deleted, and fishball-heartbeat has its own `client.js` (its settings page).* |
| Shared helper | `followInstance` / `reportCoreMissing` (was the board's `src/instance.js`, imported by the other two by relative path) moved unchanged to `fishball-shared/instance-follower`. Its users now are `amenities/heartbeat`, `amenities/taskboard`, `amenities/consultant` and fishball-ui (`packages/core/ui/index.js` and its view streams, `src/stream.js`); each member lists `fishball-shared` in `dependencies` and `bundleDependencies`, and fishball-ui, which ships inside core's tarball, resolves core's bundled copy. Every row binds through the library's one host contract, `FISHBALL_HOST`, or a frozen extension of it, never a host of its own (review 2026-12-08: fishball-ui and the taskboard had restated it; fishball-ui binds through it since then, the taskboard's copy is fixed separately). **An `attach` that throws (2026-12-08, review F1):** at load it fails the row's apply; on an `internal/service` event the follower catches it, releases the attempt (the row reads as unbound, and the next event for the instance retries) and reports it to the row's optional `onError`, by default one `ctx.logger('fishball-shared')` error line (`FOLLOWER_LOG`). It never reaches the emitter: Cordis 4's `emit` calls its listeners in one `map` without a per-listener catch, and the emitter is core's own `ctx.set` of its instance, so a rethrow failed core's publication and stopped every listener registered after the failing row. |
| Release | *Amended 2026-11-30: fishball-board does not ship; see the next row.* Decided by the user (2026-11-21): all three amenities ship in the release, together with Fishball, through the umbrella; each is also released on its own, before the umbrella. Every component is separate code: no component imports another component or any core module; what they share is fishball-shared's generic modules (at the time only `instance-follower`). The shelving rule that core and fishball-ui name the board nowhere (SHELVE-BOARD) still holds. fishball-board binds `fishballInstance` apiVersion 2 (ported 2026-11-28; it had bound 1, so beside a MULTI-0 core it stayed idle). It reads only X1 `manager.sessionId()` and X2 `manager.registerSetup()`, unchanged by MULTI-0. Its session references carry the target (the user, 2026-11-28): `ses:<targetId>:<sessionId>`, core's local target id; a new bare `ses:<id>` is refused, a stored one is kept. The planned board context block (B5) and its unused settings (`inject`, `contextCards`, `doneWindowHours`) are dropped (the user, 2026-11-28: "这个功能取消掉，现在的自动唤醒更高效一些"); the board has no settings and no prompt contribution beyond its search guide. |
| Board removed (2026-11-30) | The user removed fishball-board (`amenities/board`, `board_read` / `board_write` / `board_search`) from the repo: the package, the umbrella's row, the workspaces, its tests and inventories. The Fishball-only task board (recorded at the top of [the withdrawn per-session board section](#task-board-for-every-session-and-the-turn-end-judge-withdrawn-2026-11-29); contract [docs/plugins/fishball-taskboard.md](<docs/plugins/fishball-taskboard.md>)) is the only board. The board rows in this file are history. |
| Icons | Each package declares its own manifest `icon` (`assets/<package>-icon.svg`, listed in `files`), in ICON-SET's look (the fish on the ink tile, a paper badge with the package's own glyph): fishball-amenities a two-layer stack, fishball-board three columns (a work board; removed 2026-11-30), fishball-heartbeat a pulse line, fishball-taskboard a checklist with ticks, fishball-consultant a lightbulb (its advisory second opinion; not a bubble, which is fishball-ui's). They are apart from core's link and fishball-ui's bubble at 30 px, and from dsh-connector-amenities' tiles-and-plus. The Plugins page shows the package root's manifest icon as a data-URL `<img>` (cards 36 px, component rows 30 px), so the colours are fixed in the asset |

## 34. The Fishball page holds one live connection (2026-11-21)

**Why.** Every message sent to Fishball, text or image, stayed "sending" until the user left the page; leaving and coming back showed it had arrived. A browser opens at most 6 HTTP/1.1 connections per host (Chrome, Firefox by default), shared by every tab of the profile, and a loopback DSH serves no HTTP/2. Each open EventSource holds one connection, and DSH's own calls (session prompt, history pages, uploads) are ordinary fetches that queue behind the held ones. The page held DSH's `/plugins/events`, fishball-ui's strip view twice (targets list and brand), core's ask cards twice (ask dock and brand), and, since fishball-taskboard, its board feed: 6 of 6. The user decided (2026-11-21): "那就合并数据流，全部都走一个链接" (merge the data streams so they all go over one connection). The count must stay constant however many panels or amenities exist.

| Point | Decision |
|---|---|
| Carrier | One owner-only SSE route of core's main row, `/api/fishball/page/events?lang=&tz=` (`fishball-shared` `SEAM_PAGE_STREAM`, core `src/page/stream.js`). Each message is `{topic, frame}`. Every topic's frame is sent at open, then one per change, never an unchanged one twice. The URL names no topics: the stream always carries every registered topic, so mounting a panel never reopens it. Only the page's language (the strip is drawn in it) or Reconnect replaces it. |
| Topics | `fishballInstance.page.register(topic, {frame(url), onChange})`, additive in apiVersion 2. Core registers `asks`, the fishball-ui row registers `strip`, and fishball-taskboard registers `fishball-taskboard` (the manager session's board) while a compatible instance is present. A new amenity adds a topic, never a connection. |
| Browser | fishball-ui's client opens the one EventSource while any reader is mounted and demultiplexes by topic. A late reader gets the last frame. Health (live/stale/closed) and Reconnect are the carrier's. The kit's `topicStream` replaces `liveStream`/`langStream`, and the client service `fishballPageStream` (`subscribe(topic, {frame, health})`) is the amenities' way in. fishball-taskboard falls back to its own `/api/fishball-taskboard/events` only where that service is absent (standalone, no fishball-ui). |
| Count | On the Fishball page: one Fishball connection, plus DSH's own `/plugins/events`. That is 2 of the 6, whatever the page draws. The older per-view routes (`/api/fishball/strip`, `/api/fishball/asks/events`) stay for other readers; the page no longer opens them. |
| Rejected | A DSH stream Remote on DSH's own WebSocket, which would not count against the limit at all: `ctx.remote.$mount` accepts only contributions with the strict descriptors `dsh-typert-generator` writes at build time, and the Fishball packages are plain JS with no build step. HTTP/2 over TLS on loopback: it needs a certificate the browser trusts and DSH's webserver in https mode, which changes the user's DSH setup. Spreading streams over a second host name (127.0.0.1 and localhost): DSH's admission and session cookies are per host, and it only doubles the ceiling. Opening streams lazily or rationing them: the count would still grow with every amenity. |

## 35. Running sessions are re-read while a Fishball page watches (2026-11-22)

**Why.** The sidebar lists each connected target's running managed sessions (core `targets/sessions.js`, from `sessions_list`). That list was refreshed only on connect, on the mailbox events that can change it, and right after Fishball's own session tool call. Since WAKE-REDUCE the connector sends no event when a session starts running, only `turn-finished` when it stops. So a session that starts by itself never appeared: the user typing in it, a handed-over session already running, or a queued message whose turn starts just after `session_message` answered (that read itself comes too early). The user's choice (2026-11-22): poll, but only while someone watches.

| Point | Decision |
|---|---|
| Poll | Every `TARGET_SESSIONS.watchIntervalMs` (15 s, the implementer's choice: the user asked for a modest interval and gave no number), one `sessions_list` per connected target, only while a Fishball page holds core's page stream (§34). Core's `page.watching()` / `onWatch` says so. When the first page starts watching, one refresh runs at once. With no page open there is no timer and no call. |
| Kept | The existing refreshes (connect, `refreshOn` events, the `called` hook) stay. No new connection and no new event type. |
| In progress (2026-11-29) | The user: a session stays in this list while its root turn or any of its subagents runs, as DSH's own sidebar spinner shows it. The connector's `sessions_list` reports `runningSubagents` (its direct subagents running now, DSH's `runningChildCount`); core lists a session while `running` is true or `runningSubagents` is above 0. Background jobs do not count, as they do not for DSH's spinner. A connector without the field reads 0. No event marks a subagent starting or ending on its own, nor the end of the subagents a manager's `session_stop` cancels (that stop reports no `turn-finished`), so those changes reach the list at the next watch poll; a root turn held behind running subagents is followed by `turn-finished` at standstill, which refreshes at once. |
| Task board (2026-11-29) | Fishball's task board reads an attached session as running by the same rule from the same `sessions_list` source (one rule, fishball-shared `session-running`, used by both core's list and the board), so a session whose root turn ended while its subagents still work holds its task `in_progress` and does not wake Fishball. |
| Waiting (2026-11-30) | The user: "For the animation it doesn't count; on the task board it counts as blocked." A session whose `sessions_list` summary has `pendingInteraction` (a question, plan review or permission prompt shown to the owner) is not running (fishball-shared `sessionRunning` is false, `sessionWaiting` true), as DSH's row shows its amber warning dot instead of the spinner (Rows.tsx `sessionStatuses`: the pending interaction is primary). The sidebar still lists it, with `state: waiting` and DSH's `warning` StateDot ("Waiting for you"). `runningSubagents` is not reduced for a waiting child, as DSH's `runningChildCount` is not. The list also refreshes on the offer events that start a wait and the `settlement` that ends one, and after Fishball's own `question_answer` / `approval_answer`. The task board holds such a session's open tasks `blocked` (reason `waiting_for_owner`), never wakes Fishball for them, and returns them to `in_progress` when the wait ends; `done` and `dropped` tasks are unaffected by a waiting or running session, every move follows one status table, and closing a task (done or dropped, by anyone) stops, detaches and releases all its sessions (a session shared with another open task is only detached) (the user, 2026-11-30; docs/plugins/fishball-taskboard.md §3.1). |

## Fishball-only programmatic tool calling

Fishball uses DSH 0.2.2's built-in PTC executor by default, not the shipped coding preset. Core
mounts the executor on the Agent identified by its manager record, keeping the preset, permissions,
and other sessions unchanged. The child profile's `fishball-core.config.ptc` can select native
execution at the next process start; placement does not own that setting. On the Fishball page,
Native calls and nested PTC dispatches both produce `message_user` bubbles. Pre-cutover calls retain their original rendering.
On resume DSH restores the same journal and compaction surface, and assembles the current executor’s
tool list for new work. Fishball does not rewrite tool-call history, force compaction, or fork the
session as part of this change.

## Fishball question cards

| Point | Decision |
|---|---|
| Scope | Superseded by §41.2 Q1 (F04a): main keeps the native `ask_user_question` beside these cards; only the task root denies it (§41.3). |
| File a question | Fishball calls unprefixed `ask_user({context?, images?: [{path, caption?}], questions: [{id, question, header?, detail?, options?: [{label, description?}], multi_select?, notice?}]})`. Core persists one local card for the batch and returns `{cardId}` immediately. Neither native nor programmatic calls wait for a reply. Every card must be answerable on its own (the owner, 2026-12-10: "要求在卡片中包含所有回答所需的信息，还是以卡片为主要的沟通方式"): `context` (card, Markdown, ≤ 4000 characters) and `detail` (question, Markdown, ≤ 2000) hold the facts; `images` are absolute local PNG/JPEG/GIF/WebP files (≤ 6, ≤ 10 MB each) that core copies with the card, sizes from their headers and serves owner-only at `/api/fishball/asks/image?card=&n=` until the card settles; context places image n with `![caption](image:n)`. Over-long or malformed fields are refused with a precise problem, never cut. |
| Notice (the owner, 2026-12-13; revised the same day after seeing it live) | A notice is a question card with NO option at all: its only control is the card's default Skip, everything else identical. Fishball sets `notice: true` and gives no options for information that needs no reply (persona and ask_user wording: never invent acknowledgement or OK options); `questionsOf` keeps the mark and stores an empty option list, and a stored notice re-validates with it. A notice with any option, `multi_select` or an approve `request` is refused. The first build's fixed `收到` option is gone. Skip sends the normal skipped answer to Fishball; as on any question without options, a send from DSH's composer while the notice is expanded answers it with that text as `custom`. Kind colours: Question yellow (warn), Notice blue (business), Approval red (error, high-risk; its approving option keeps the shield), Review unchanged. |
| Show the deck | The question card redesign v9, approved by the owner on 2026-12-10 ("这个设计对了…开始开发吧"; design docs on branch design/question-card-redesign, docs/design/question-card-redesign/). Closed, one pile line in the owner chat's `conversation.input.dock`: the front card's kind tag, "Waiting for you · N", its title, mini tabs and an amber dot for an arrival (an arrival never opens it). Open, the same dock draws the window over the conversation area at a fixed height measured from the page, at most 1080px (the owner, 2026-12-11: on a 4K or portrait screen a full-height deck is hard to read; above it the conversation shows; the owner, 2026-12-12: the card's maximum height was too low, raised by 50% from 720px); DSH's own composer stays visible and usable below it (the owner, 2026-12-11: no composer takeover). The window has no backdrop of its own (the page's colour, so the transcript under it stays hidden) and its head shows only its title: no ‹ n / N › pager and no collapse button (the owner's send-back, 2026-12-11). A click anywhere outside the cards, the image viewer and DSH's composer closes it (floating layers DSH portals to the body, such as a composer menu, do not count); a click on a card's tab brings that card to the front. Cards behind are reached by pointer only (the owner accepted this). One deck card per pending question, folder tabs in a two-per-row left/right staircase (one per row below 600px), kind colours and tags (Question, Notice, Approval, Review: a projected card of the Task Board's review source), the front card's message (context with its images, capped at 260px / 200px narrow, full size on click, Esc closes; the question's detail) and then, in the same scroll area, the question and its options. While a question card is expanded its frame runs on under DSH's composer, so the composer reads as part of the card (the owner, 2026-12-12): the card is 6px wider than the composer card on each side (measured from DSH's composer card itself, again on every layout change and breakpoint crossing) and closes 6px below it. The real bar grows into one closed SVG contour (Sleeve, 500ms); closing releases the composer before sliding into the bar (380ms). Reduced motion jumps to the endpoint. The contour encloses intervening DSH panels and the composer even under contributed review rows. Press, release and click must all be outside: the seam and rim use the same path as the drawing. A short card keeps all of it together at the bottom, every description directly above the question (blank top; the owner, 2026-12-11: descriptions split between top and bottom read as separate); a long one scrolls from its top. Hovering a card behind lifts the whole card 6px; only a card's own tab and body take the pointer (the owner's correction of the v9 mockup). Manual switches drop the cards in front straight down and out. An answer (the owner, 2026-12-11: 「卡片边框先轻微闪一下绿光；再用现有的切换标签动画，把这张问题卡片滑下去。动画直接复用」; later the same day: the flash and the slide start together) flashes the card's border soft green and, in the same moment, slides the card down by that same tab switch to the next card; a skip slides without a flash, as does everything under reduced motion. The last card drops with nothing surfacing, and the window closes once the drop has played. An animation plays once, in the window it was made for: closing right after an answer and reopening does not replay the answered card's exit (the owner, 2026-12-11). |
| Answer on the deck | **The owner, 2026-12-11 (send-back of approach D): the card shows only the question, its options and Skip; the answer is typed in DSH's own composer, never in a second input on the card.** The deck never disables DSH's composer. The expanded card is the deck's front while the window is open (none while it is closed; open state and order are kept in sessionStorage, so a reload expands the same card). While a question card is expanded, a send from DSH's composer (an Enter DSH would send: plain, Ctrl or Cmd; or a click on its Send button with something to send; slash-command lines too, so commands do not run while a card is expanded) is intercepted and becomes that question's answer; it is never a chat message. DSH has no public hook before its own send, so the window listens on DSH's composer card (`data-composer-card`) in the capture phase and stops such an event before DSH's editor and Send button see it; the draft is read through DSH's public `useInput` and cleared with `inputActions.setDraft` once core took the answer. **One draft per card (the owner, 2026-12-12, M1: a pick on card A, a switch to card B and Enter answered B with A's options).** DSH's composer draft (text and attachments) is bound to one question card at a time: expanding another card keeps the composer's draft under the card it was typed for and loads the new card's own (empty when it has none; attachments are taken out and put back through DSH's input face, never released while their card is in the deck), and switching back restores it. A send or an option pick acts only when the composer is bound to the expanded card, so card B never takes card A's draft. With text present, Skip shows “click again to skip”; a second click during the tooltip discards the draft on acceptance. No rebinding happens while an answer is being posted (a refused card comes back with its draft) or while DSH holds the draft for a send of its own. Closed or on a contributed review row, the composer holds the owner's chat draft. A review in front also shows the owner's current composer draft as read-only text on the card (the review's answer for a projected question, the chat draft for a contributed row). Opening a question saves that draft separately and closing restores it. A departed card (answered elsewhere or withdrawn) loses its entire draft, never contributing its text or attachments to another slot. While an answer posts, DSH's composer of that conversation is blocked through DSH's public composer block ("Sending your answer…"), so the owner sees that edits wait until the post settles (H2). The block is an affordance, not the guarantee: DSH does not promise that no draft change lands while it is raised (a host limitation, accepted with a note in the round-3 browser test). The correctness boundary is the snapshot check: the answer is posted only while the composer still holds exactly the captured draft, and the send guard swallows every further send. Once the POST has started nothing retracts it: removing an attachment then does not take it out of the submitted answer. A kept draft keeps DSH's structured content (reference and command chips) and the options its last pick wrote, which come back with it (M1, H3), and an undo or redo that would cross from one card's draft into another's is held back (DSH's editor has one undo history). After acceptance only the submitted text revision and still-present submitted attachment ids leave the composer. Later edits and additions stay unbound until the owner empties the input; they cannot answer the next question or replace its or the chat's saved draft. An inactive or locked composer waits to swap until shown and editable; when the manager moves, its former conversation restores the owner's draft instead of exposing a stale answer. Every whole-draft write of the deck, an option pick included, is one write behind the undo fence, so a pick never reopens the previous card's undo or redo steps (N-H3). Serializing an answer's attachments and posting it are one guarded transaction: the send guard and the composer block are raised at the send, released also when serialization fails or the block itself cannot be raised (R3-L1), and the answer is posted only while the composer still holds exactly the captured draft (N-M1) and its question still means what the answer was built against: the same card, conversation, options with their approve marks, single or multi choice, answer bound and approved request (R3-M1; a display-only refresh of the question's text, header, detail or option descriptions does not stop it). DSH's Send button is recognised by its place, the last button of the composer's control row carrying `aria-busy`, never by that attribute alone: DSH's image previews in the composer carry it too, and clicking one never sends (R3-H1). The undo fence belongs to the conversation's mounted editor, not to a live stream: while the asks stream is stale it still holds an undo or redo that would cross into another card's draft, and a send while a question card stays expanded on a stale stream is swallowed, neither an answer nor a chat message (R3-H2). The draft binding does not need the stream either (R3-H2, round-3 browser test): DSH's composer stays mounted and editable while the stream is stale or closed, so a card switch then still keeps the composer's draft under its card and loads the new card's own behind the undo fence; only answering waits for a live stream. An offered option label may not contain a character DSH's composer strips from text written into it (U+FFFC, U+E100–U+E11D), since the pick it writes would then not be recognised (R3-M2). Stored drafts are checked on load (chips as DSH checks its own stored draft; malformed chips load as plain text), and stored or stale picks count only while they are distinct options of the question spelling the draft's text, so they can never leave the deck posting (N-M2). The binding and the kept drafts (texts, chips and picks; never attachment ids) live per conversation in localStorage, where DSH keeps that conversation's composer draft (M2), so binding and draft survive together. Shift+Enter, an IME's Enter, an Enter on a highlighted row of DSH's candidate menu (it picks the row), and every send while no card is expanded stay DSH's own, so such a message is an ordinary message and affects no card (「如果当前界面展开了卡，那就回答那个卡，如果没展开卡，那就正常发消息，不对任何卡片产生影响。」). A blank or over-bound draft, a held Enter and a send while an answer post is in flight post nothing. The card leaves (flash and slide) as its post starts; a refused post brings it back to the front with the refusal on it. The options show as picked from the composer's text (multi-choice: a comma list read back against the known labels, so a label may itself hold ", "; labels compare trimmed). A click writes the option into DSH's composer (multi-choice toggles its label); when that would drop typed text (a single-choice text that is not exactly one label; a multi-choice item that is no label) the first click changes nothing and a tooltip by that option fades in and out (equal fades) saying 「再次点击以覆盖已输入文本」; a second click on the same option while it is still visible overwrites. After any option click the keyboard is in DSH's composer with the caret at the end (the owner, 2026-12-11), so Enter sends the answer at once or typing extends it. Typed text on an approval card shows that it does not approve. A Task Board review is a projected question card like any other (the owner, 2026-12-11, item ④): its facts and roster in the detail, one option (Accept, or Approve for a step), typed text as the Send back reason. |
| Round and retries | The asks route and page stream share `{managerSessionId, deckId, queuedCount, cards, rows?}`. Both IDs are nullable strings. The count includes only held answers and skips for the current session's open round, shared across views. POST `/api/fishball/asks/answer` with `{sessionId, deckId, submissionId, cards: [{cardId, version, answers}], attachments?}`. Retry an uncertain result with the identical body. Validate versions, choices, permitted skips and attachment ownership before claiming the questions. A stale round cannot accept new answers. Keep the draft on refusal. |
| Close | Each accepted answer or skip is durable context held indefinitely, even through restart, owner chat and other wakes. The last answer and close commit together; withdrawal of the final question can also complete the round. Passive rows do not prevent completion. Outside dismissal or unconsumed top-level Escape posts `{sessionId, deckId}` to `/api/fishball/asks/deck-close` after pending submission. Viewer Escape, transient UI changes and unmount do not close it. A nonempty round, including skips alone, yields one immediate marker. Empty or repeated closes never wake. Unanswered questions remain pending. |
| Admission | Release that round's replies with the eligible queue, never as individual steers. The marker carries no model text. Verify each answer's binding, content and attachments against the admitted input before granting one-use approval or applying projected answers (including Task Board review and feedback). A provider refusal returns that answer with its reason, not the rest. A projected question may bound typed text (`maxLength` in code points; Send back reason: 500). |
| Accept carries the mark, reject needs text (the owner, 2026-12-15, two rulings the same day) | A single-choice click only selects; one send from DSH's composer posts the selection and the typed text as its note. The selection of an option that needs no note rides as an invisible U+2060 WORD JOINER in DSH's draft, which makes DSH's own Send take a bare choice (U+200B is Lexical's IME sentinel). An option that needs a note (`needsNote`: a review's Send back; every non-approving option of an approval question, as core reads a stored approval) puts no mark there and takes one out: it shows selected, but DSH's Send stays off until text is typed. On a `choiceRequired` question with exactly one such option, any send without the mark is that rejection with the text (also with nothing selected; the option then shows selected); a send with the mark is the acceptance, its text a note, the mark alone a bare acceptance. Deleting or undoing the mark reverts the selection (to nothing, or to the rejection over typed text); a paste or copy never carries the mark; whitespace alone is no answer; Skip over the mark alone skips at once. The deck strips the mark from every answer and chat send and core strips it from every note, so it never reaches Fishball, the model or a log. One rule for every card, read from the general flags, never from the card's kind (`client.asks-model.js` `rejectionOf`, `singleSelectionOf`, `pickChoice`; `question-shape.js` `approvalRead`). Only an approval card and a review card hold a send back for `choiceRequired` (text with no option) or `needsNote` (that option without text) (`client.asks-model.js` `decisionHeldOf`); a question card holds neither and posts `selected: []` plus the typed text, never U+2060 (the owner's ruling). An option's content sits centred in its button both ways. |
| Withdraw | Fishball calls unprefixed `ask_user_withdraw({cardId, questionIds?})`, which returns at once with `{ok, cardId, withdrawn, answered, skipped, unknown}`; omitted `questionIds` means every pending question. Withdrawn rows leave the pile live; answered and skipped questions stand and are only reported; a later answer to a withdrawn question is refused `expired` and nothing is delivered. An unknown or foreign cardId is the refusal `unknown-card`. It reaches only Fishball's own question cards. |
| Boundary | The cards and answers are local to Fishball; there is no new connector tool or protocol change. Managed sessions' questions, plan reviews and permission requests never show in the pile (below). |

### Managed-session questions and plan reviews stay with Fishball (2026-11-30)

The user: the English original of a managed session's question must never reach them in Fishball. The 2026-11-28 phase 2 ("rows in the pile", handed to the user by `question_answer` `toUser` or automatically at the end of a Fishball turn) is removed; on 2026-11-30 both copies showed and the English row, answered first, overrode the user's answer to Fishball's own Chinese card. Later the same day the user made it final and extended it to permissions: "Do not allow cards to go directly to the user. Managed sessions' questions can only go to Fishball. Only Fishball may ask the user. Delete ALL code for managed sessions asking the user directly."

| Point | Decision |
|---|---|
| Nothing direct | A managed session's `question`, `plan-review` or `permission` offer is never a card, a panel row or a Fishball notice. The "Waiting for you" pile holds only Fishball's own `ask_user` cards. Removed: the permission ask-card store and its `fishball_core_asks` table use, the automatic Allow once / Reject card on the connector's `permission-escalated` notice, the turn-end auto-escalation of opted-in permissions, each target's namespaced `ask_user({offer_id})` filing tool, the panel's Permission rows and their notices, `ui.asks`, the `AskCard` contract and the answer route's `{handle, choice, text?}` body. |
| Connector | `question_answer` has no `toUser` and no `note` (part 1). `approval_answer` has no `escalate` (part 2; dsh-connector mcp-schema README, NO-DIRECT-TO-USER amendments): its decisions are `allow`, `grant`, `reject`, every accepted call settles, and the `requests.autoEscalatePermissions` setting, the `permission-escalated` notice and the descriptor's `autoEscalatePermissions` are gone. Escalate was removed rather than kept as "leave it open": an unanswered request already stays open with no timer, so such a decision would do nothing. |
| Fishball's way | Fishball answers with `question_answer` / `approval_answer` when the user's own words cover it; otherwise it asks the user with its own `ask_user` card, in the user's language and its own words, and answers from the reply (persona, "Only you ask the user"). |
| Events hidden from the chat | The page claims composite `fishball-wake` inputs and projects only the readable owner replies, Reminder rows and public plugin portions by block range. Internal connector, board, heartbeat, pending-request and guarded mail content stays hidden. Legacy history retains its original rendering. |
| Reminder | After a work turn not stopped by the owner, `src/manager/pending-requests.js` reads live `sessions_list` and `approvals_list` results. Exclude handled offers from all admitted items, arrivals since turn start and requests covered by open cards. Ignore stale reads after a newer work end, Stop or rebind. If any requests remain, enqueue one ordinary reminder keyed by session and end sequence with age, repeat counts, target-qualified answer tools and a quiet exit. Counts advance on durable acceptance. A reminder, heartbeat or board notice alone does not trigger another reminder. The hidden input is separate from any [direct reply](../docs/design/direct-reply.md). |
| Other wakes | Unchanged: an undecided request has no timer (R-CON-05); it is listed by `approvals_list`; the session shows as waiting in the sidebar and holds its attached tasks `blocked` (`waiting_for_owner`); a question whose call ended sends a `question-call-ended` notice; heartbeats still wake Fishball. The task board no longer holds its wakes for open permission cards (there are none). |
| Session's own UI | DSH's own question card in the main DSH still opens and can answer; the first answer wins (§21). It is DSH's built-in UI, not Fishball code. No code of ours pushes a managed permission to DSH's stock prompt any more: it shows only when the session leaves management (release, take-back, revocation), a failed offer, or the connector closing, when nobody manages it. |
| Old records | Records of the removed permission and managed cards in `fishball_core_asks` are no longer read; the table is not opened. |
| High risk and incomplete arguments (the user, 2026-11-30, final) | Without `escalate`, two kinds of request could only be rejected. High risk: the connector's owner switch (`requests.allowHighRisk`, refusal `allow-needs-low-risk`) is removed and the switch moves into Fishball ("This high-risk switch should be in Fishball. That way the requests still come in, and inside Fishball you can ask the user for approval through the question card"). Core's setting `approvals.highRiskNeedsUser` (default on, a switch on core's settings page): when on, Fishball's `approval_answer` with `allow` and risk `high` is refused by core before sending unless it carries `userApproval: {cardId, questionId}` naming one of Fishball's own question cards whose answer the user gave and DSH delivered, picking the option Fishball marked `approve: true` (`ask_user` option field; at most one per single-choice question). A skip, free text or another option approves nothing; one approval allows one request (used up; given back if the connector refuses the allow). The gate covers `approval_answer` and `prompt_answer` (a managed session's showing prompt), on the model's calls and on a plugin's scoped bridge client alike; a call that may have reached the connector keeps its approval spent. When off, Fishball allows high risk on its own judgment. Core strips `userApproval` before the call; risk and reason are still sent and logged (`src/asks/high-risk.js`). Known limit: the gate trusts the risk Fishball names; a call it labels `low` is not gated (the persona's rubric decides). The approval is bound to one request (the user, 2026-11-30): a question with an approve option must name `request: {sessionId, requestId}` (the permission's approvalId, or the prompt's promptId), and the gate accepts it only for the allow of that session and request; a settled card keeps the bound requests (`approvedRequests`). On the card the approving option shows a small shield and "Choosing this approves one high-risk request" so the user sees what that choice authorises. A grant stays low risk only (`grant-needs-low-risk`). Incomplete or truncated arguments are always rejected by the connector before any offer, telling the session to split it into shorter calls; the `requests.autoRejectIncompleteArguments` switch is removed. Stored values of the removed connector settings are ignored. |
| Fishball notice (2026-11-29, kept) | Every new row of the pile (Fishball's own questions) is announced with embed-UI's `notify`, `important: true` (`src/asks/notices.js`): one notice per feed change, "Fishball: <row title>" for one row, "Fishball: N questions need your answer" for several, to the hosted parent's DSH or every connected target when standalone. Rows already pending, at start or announced earlier, are never announced again while their card stays open. A refused notice is logged. The persona tells Fishball not to send its own notice for them. |

## Task Board v3: Projects

The owner-approved [v3 design](<../docs/design/taskboard-v3/README.md>) (implemented 2026-12-04) replaces
the task tree with flat tasks in nestable Projects (board folders with a Default Project), drops
task progress, makes Send back decide the filed review, and lets only unattended In progress work
wake Fishball by its status. **Queue follow-ups (§29):** publish newly actionable facts after commit,
without waiting for manager idle. After each completed manager turn, including chat, heartbeat and
board-only turns, enqueue one ordinary follow-up per unhandled task, not per step. The task's steps
share one item, keyed by session, end sequence and task. Stop, abort and teardown do not count.
Worker activity, owner pause, holds, watch arms and dependencies still determine eligibility. A
missing board view defers work; a change rechecks it without resetting the delay. No board sender,
reservation or delivery receipt remains. **Alpha policy (the owner):** until the switch from alpha to beta, an
upgrade may destroy earlier data with no compatibility, import or rollback. V3 deletes the earlier
board domains once and starts empty. See [the Task Board contract](<docs/plugins/fishball-taskboard.md>).

## Task Board v3.1: Procedures

The owner-approved [procedure design](<../docs/design/taskboard-procedure/README.md>) (implemented
2026-12-04): reusable procedures (global or per Project, inherited by subprojects) of stages with
parallel steps; each step worked by its own newly attached session; a finished step's session is
released and the task held Blocked until the next step has one (that gate wakes Fishball once per
settled stop); optional owner review per step; skip, redo and revise only through Fishball in chat;
Awaiting review only after the last stage. The v3 board is wiped once (alpha policy). See
[the Task Board contract §9](<docs/plugins/fishball-taskboard.md#9-procedures>).

## Task Board procedure loops: the step judge

The owner's decisions (2026-12-07; design branch `design/procedure-loops-arch`): a step's Instruction is
Fishball's rule; the one new step field is **Auto-judge instructions** (`autoJudge`, 0–1000). When the
Auto-update model is set, it judges a returning step that has them with exactly one `step_transition`
tool call (done, redo to a named earlier step, or unsure); anything else is unsure and Fishball is woken as
before, its step's wake held meanwhile (≤ 30 s). Owner-review steps and the last stage's steps always go to
Fishball (the owner, 2026-12-07, superseding Q13), as does a redo past a pending owner review. Task statuses stay host rules, and the old note-append on every return is removed. Redo
takes a note; steps count their runs; a rewind drops the stale owner decision. See
[the Task Board contract §7](<docs/plugins/fishball-taskboard.md#7-auto-update-model-the-step-judge>).

## Task Board Home: the cockpit

The owner sent the procedure review back because Home looked like a Project page. The approved
[Home design](<../docs/design/taskboard-home/README.md>) (2026-12-05) makes Home a cockpit: a dark
band with one numeral per open status, Needs you / Running / Blocked rows across Projects, and Project
tiles. Project pages keep the breadcrumb and folder layout. Every progress or status bar is removed.

## Task Board v4

The owner's order (2026-12-09) and the approved [v4 design](<../docs/design/taskboard-v4/README.md>)
remove `todo` and turn `watching` from a status into a task kind. The owner's final answers:
existing `todo` tasks become `in_progress`; a watching task keeps monitoring something that keeps
happening and takes a set reaction when it does, may carry sessions and a procedure, and has only the
statuses `watching` and `dropped`; `taskboard_write_watch_hook({instruction, task})` writes its hook
with a subagent and creates the armed task in one step, and `taskboard_add` refuses the watching
kind; a fired watch stays `watching`, shows **Fired** and wakes Fishball with what it watched for and
the reaction until Fishball re-arms or drops it; watching tasks are a separate Home count and are not
in the stacked bar (no hatched segment). Work tasks are created `in_progress` or `blocked` with a
hook, and no status is passive. The board moves to `fishball_task_scopes_v4` by a board-preserving
migration that backs up the v3.2 file and never deletes it. This supersedes "a todo task never wakes
Fishball" (2026-12-02) and "Todo is passive context only" (below). See
[the Task Board contract](<docs/plugins/fishball-taskboard.md>).

## Task Board selective v2 restoration

Its task tree and migrated store are superseded by [Task Board v3](#task-board-v3-projects). The
Fishball chat waiting panel hosts owner review decisions and question cards for user-feedback
blocks. Explicit blocks use exactly one unblock hook. Todo is passive context only (superseded by
[Task Board v4](#task-board-v4): there is no `todo`). Routines and wake limits are removed. Watching
tasks arm reusable hooks (in v4, watching tasks are their own kind). The connector shows
an optional quick-access row for a connected agent with an effective URL, not a fixed embedded
Task Board. The main DSH sidebar also keeps its built-in **Fishball** entry while the hosted
instance is installed and enabled. This row opens the same trusted portal as **Plugins → Fishball
instance → Open Fishball**, without depending on pairing or an advertised or overridden URL.
Quick access uses a separate isolated frame; an agent URL never replaces the hosted portal. See
[the Task Board contract](<docs/plugins/fishball-taskboard.md>).

**Connector Tokens settings.** Each token defaults to a compact line with its label, pair identity
and status, and the same override-first URL as the sidebar, with its source. **Edit** expands the
label and override fields in place. **Save** uses the DSH config form for the local label and the
existing settings route for the override, separately from staged enable, reorder and delete changes.
**Use Fishball URL** clears the draft override; saving it blank follows the Fishball publication.
**New token** opens one blank row in the same editor; no other row can be edited at the same time.
**Cancel** drops the unsaved row, even after typing. **Save** uses the existing create route and
one-time reveal, leaving a collapsed entry. Overrides still require a connected, enabled pair.

## Task board for every session, and the turn-end judge (withdrawn 2026-11-29)

**Replaced on `fishball-task-scopes` (2026-11-29):** the user has withdrawn the general-board design below. The [Fishball task-scope proposal](<docs/proposals/task-scopes/README.md>) replaces it with one Fishball board, explicit worker attachments, scoped return updates and per-task routine/idle wakes. Host rules enforce status transitions: attaching starts a `todo` task atomically; `in_progress` is host-derived (the user, 2026-11-29: any running attached session forces and holds it; nobody sets it by hand; leaving it needs every attached session stopped); Fishball can mark work `done` directly. **No review queue (the user, 2026-11-29):** nothing an agent or the auto-update writes waits for the owner's confirmation; the updater's validated patch (progress, notes; never a status) applies directly, Fishball's allowed status changes apply directly (`done` files nothing), and `awaiting_review` is an ordinary "waiting for the owner" status the owner changes like any other. There is no Confirm / Reject UI or review route; pending reviews on old boards are applied directly (their suggested status/progress) and logged in the task's activity. The auto-update is one single-turn, tool-less model request whose only accepted answer is the strict `{"patch":[{taskId, progress?, noteAppend?}]}` JSON; anything else is rejected whole. The contract is [docs/plugins/fishball-taskboard.md](<docs/plugins/fishball-taskboard.md>). Uncapped `in_progress` tasks continue after every ordinary Fishball stop if no attached worker is running (a `todo` task never wakes Fishball, with or without a routine: the user, 2026-12-02, superseded by [Task Board v4](#task-board-v4); the owner's Reopen sends one wake of its own); daily caps reset at the owner’s local midnight. **Read-only board, quoted into chat (the user, 2026-11-30;** [proposal](<docs/proposals/taskboard-quotes/README.md>)**):** the task detail, the edit mode, the routine form and the owner's whole-board save are gone; Fishball alone sets tasks, statuses and routines with its tools. A card quotes its task (`{"id","title"}` JSON) into Fishball's composer through DSH's native `inputActions.insertQuote`, and Fishball's guide says how to read it. The summary is one stacked bar of the open tasks per status plus their average progress, or the onboarding's smiling fish with "Well done, board clean". The owner's only task writes are **Drop** (the host stops and releases the task's sessions through core's bridge, `session_stop` then `session_release`; a session shared with another open task is only detached; Fishball gets one non-waking notice), **Approve** of an `awaiting_review` task (one click, to `done`, through the same shared close as Drop: its sessions are stopped, detached and released, one shared with another open task only detached; Fishball gets one non-waking, information-only notice; [proposal](<docs/proposals/taskboard-approve/README.md>)) and **Reopen** of a done or dropped task (back to `todo` with a required one-line instruction carried in Fishball's one-time reopen wake). No hard delete. The table below records the withdrawn staging implementation.

**Authored task blocks (2026-12-03).** The existing board stores an optional reason and one unblock hook per authored block; no existing rows are rewritten. Time, completed-dependency and feedback hooks unlock the task in place and record their resolution without changing the status. The feedback hook uses the normal waiting-panel question and reply outbox; durable admission both delivers the answer and drives the matching board unlock, with no separate answer wake. Host session rules can supersede an authored block when work actually resumes or a native request takes precedence. See [the block contract](docs/plugins/fishball-taskboard.md#authored-blocks).

The staging implementation superseded §31's manager-only board and the 2026-11-27 auto-update. Its design was the
`docs/proposals/general-taskboard/` proposal (deleted 2026-11-30; see 6f18ad45 in the git history); the contract in force is
[docs/plugins/fishball-taskboard.md](<docs/plugins/fishball-taskboard.md>). The user's decisions
(2026-11-28):

| Point | Decision |
|---|---|
| Scope | Works in any DSH, for all sessions, without Fishball. Package and row stay `fishball-taskboard` at `amenities/taskboard`. Fishball only through an optional `ctx.get('fishballInstance')`; no other amenity's shared code. |
| Board | One per session (tasks + memos + reviews), domain `taskboard_sessions`. Tools, guide and memo restore in every agent's own scope. The Fishball panel shows the manager session's own board. |
| Judge | At every eligible turn end, one tool-less request to the judge model both patches the board and decides whether to wake the same session (whitelisted text). It also runs on empty boards and final turns; a stop may still write the final progress. Judge model: the model that produced the turn's final reply, or a pinned one; never a fallback. |
| Defaults | On, globally and per session. |
| Pause | After 3 consecutive valid judgments without verifiable progress; no total cap. Also on a human message or interrupt, a pending question or permission, an error or quota. Blocked tasks are not work to continue. Only an explicit resume clears it. |
| Review state | One status per task (the user, 2026-11-29: "a task is either awaiting review or in progress; only after the review is it done"). Filing a review moves the task to `awaiting_review`; the owner's confirm makes it done; a reject or withdrawal restores its earlier status and progress. Agents and the judge cannot set or change an awaiting task; existing pending reviews are migrated at start. The board shows one chip per task. |
| Safety | Item-by-item patch validation; done/100% only through the owner's review; a malformed, stale or injected response is rejected whole (no change, no wake, no retry); the settings show the privacy note. |
| /goal | Taken over on install: native driver and Web bar disabled by the bundle patch; `/goal` and the goal tools shadowed per agent; active goals imported as tasks. |
| Launch gates | Automation runs only while /goal is verifiably taken over and the human-first fences are verified for the running agent loop; otherwise the board is manual only and the panel lists what is missing. |
| Migration | The old Fishball board goes only to the verifiable original manager session (chat.json + a cold read of its log), into an empty board; otherwise it is kept and not imported. |

## Fishball Consultant

The Consultant is an independently installable amenity (redesigned by the user, 2026-11-29: "consultant就在fishball的内部开，不用去DSH里面开，直接就是fishball内的一个fishball子代理，结束咨询后回收"). `consultant_ask({subject?, question, evidence?})` starts one fresh `spawn` subagent of Fishball's own manager session on the user-configured consultant model, waits for its advice, returns it to Fishball and disposes of the subagent. It never reaches the main DSH or the connector. The subagent runs under the package's own tool-less `fishball-consultant` preset. The only setting is the model (provider/model plus effort, from the Fishball DSH's catalog; no default). There are no threads, approval cards, close tool, history replay, archive or limits: a follow-up is a new ask carrying the earlier advice as evidence. Advice stays advisory: Fishball decides and acts. A member supplied by fishball-core (§36) cannot be removed on its own; this build supports disabling its row. See the [amenity guide](../amenities/consultant/README.md).

**Browser copies (2026-12-08).** The settings page (`client.js`) keeps hand copies of `src/consultant.js` `modelOf` (as `routeOf`, with its `trimmed`) and of `src/constants.js` `MODEL_SETTING.field` (as `FIELD`), because a DSH client factory cannot import Node modules. They are not generated like `client.settings-kit.js`: the copy is five lines. The `consultant route parity` test fails when either copy differs from its source. A blank effort is sent as none, so DSH keeps Fishball's own effort when the consultant runs on Fishball's own provider and model (dsh-subagent `resolveChildAgentOptions` inherits the parent's `reasoningEffort` and drops it only when the provider or model changes and the child names none; checked in DSH 0.2.2-rc.5 and 0.2.3-alpha.2); the README says so.

## 36. Hosts bundle their amenities; the umbrellas are deleted (2026-12-05)

**Why.** The owner decided that every package stays its own npm package, but installing the connector
or Fishball installs and activates all of its side's plugins, by plain npm dependency. The umbrellas
`fishball-amenities` and `dsh-connector-amenities` (and the private suite `fishball-integration-amenities`)
are deleted. Plan and migration: [packaging-bundle](<../docs/design/packaging-bundle/README.md>).

| Point | Decision |
|---|---|
| Fishball side | `fishball-core` lists `fishball-heartbeat`, `fishball-taskboard` and `fishball-consultant` in `dependencies` and `bundleDependencies`; its patch inserts their rows and `preset-fishball-consultant` with unchanged ids, so saved settings carry over. Each member keeps its own patch for a standalone install. No member imports core and core's code imports none of them. The private `fishball-mail-triage` pilot was removed (§41.3, F08). |
| Connector side | `dsh-agent-connector` depends on and bundles `dsh-connector-adapter` and `dsh-connector-watchdog`, inserts their rows (plus `preset-watchdog`) and carries their settings pages (`client.amenities.js`). The root `dsh-fishball-bundle` depends on `dsh-agent-connector` and `dsh-instance` only. |
| Settings pages | fishball-heartbeat has its own `client.js` (as consultant has), registered for both origins: installed alone or through fishball-core. |
| Hosted child | dsh-instance places `fishball-core` alone and withdraws an older `fishball-amenities` from an existing child before installing (no user action). |
| Standalone migration | Remove `dsh-connector-amenities` / `fishball-amenities` **before** upgrading: two bundles inserting one row id stop DSH's boot. |
| Release | 11 published packages, members before their hosts ([RELEASING.md](<../docs/RELEASING.md>)). |

## 37. Settings redesign: one settings system, Exposed URL and a fixed Fishball port (2026-12-06)

**Why.** The owner approved the settings redesign ([design branch `design/fb-exposed-url`](<../docs/design/settings-redesign/IMPLEMENTATION.md>)):
one look, save rule and motion for every Fishball and connector page in both hosts, and a way for the main DSH to open
Fishball at the owner's own public address.

| Point | Decision |
|---|---|
| Kit | `fishball-core/client.settings-kit.js` is the one source (tabs, cards, rows, (i) tooltips, staged save, motion tokens, the design's copy); `scripts/client-stamps.mjs` copies it into the connector, heartbeat, consultant, mail triage and the root bundle. |
| Copy | Only the design's `copy.js`/`mockup.js` words or already shipped strings. "Refused" and the four Test results have no Chinese yet. |
| Fishball page | Tabs General, Connections, Approvals & wake, Add-ons (a slot the add-ons register into), Plugins; the Fishball section shows only core's editor. |
| Exposed URL | Superseded by §38: merged into the Quick access URL. `remotePageUrl` removed. |
| Fishball port | A DSH-level setting the instance owns (owner, 2026-12-06): dsh-instance's `childPort` (1–65535, empty = automatic), set on the instance's settings page; read at each launch and probed; a busy one fails the start with `CHILD_PORT_BUSY` on that page instead of moving to another port (Decision 1, revised by the owner on 2026-12-08 after security finding I-01: a tunnel aimed at the fixed port, and the framed Quick access URL with any `?token=`, would otherwise reach whatever process holds it; it used to fall back to an automatic port with a warning). Fishball's own settings do not show it: Fishball is a complete DSH that the instance manages. |
| Hosted permissions | Only a fixed loopback port and the Quick access URL host on the /api fence; sign-in, debugger-flag removal and plugin operations from the main DSH are unchanged ([instance README](<../dsh-fishball-instance/packages/dsh-instance/README.md>)). |
| Connector | Tabs Access tokens, Sidebar (show, display name, Override URL, order), Watchdog, Tool overrides, Advanced, About, on the Plugins page and as a "Fishball connector" Settings section. |

## 38. Single sidebar URL (2026-12-07)

**Why.** The main DSH ignored the address of the Fishball it hosts, and two address settings confused the owner
(m07312). Design: [docs/design/single-sidebar-url](<../docs/design/single-sidebar-url/PLAN.md>).

| Point | Decision |
|---|---|
| One setting | core's `quickAccessUrl`, sent with `set_access_url` to every target, the parent included. Exposed URL, `set_page_url` and `GET api/fishball/exposure` are removed; a stored `exposure.url` is inert (no migration). |
| Hosted row | Override URL ▸ the current hosted entry's offer ▸ local admission; with a URL the trusted frame opens it on every page name, loopback included. |
| Sign-in | The owner may put the fixed public token in the URL (`https://<host>/?token=…`); the edge redeems it into a partitioned cookie and redirects to `/`. The owner accepts that every connected DSH receives the URL (Q0). |
| Test | On the Quick access URL row, every profile; the probe never sends the query or fragment. |
| Open in new window | On a framed hosted URL and on quick access rows (Safari, sites that refuse framing). |
| Trusted host | dsh-instance passes the Quick access URL's non-loopback host as `--trusted-host` (Restart needed after a change). |

## 39. History trim withdrawn; clear session (2026-12-10)

**History trim is withdrawn** (the owner, 2026-12-10: "找到之前的 commit，逐步撤回就行了"). Its commits were reverted one by
one, so a compaction no longer switches the manager to a successor session; the manager keeps one session until the
owner clears it. The former §39 and `docs/design/history-trim/` are in git (staging `3e5dbd40`). Sessions earlier
builds rotated out stay where they are, in the manager's workspace, until a clear archives them. Core's mail guard, which
treated the mark `plugin:fishball/mail-exposure` (SEC M-1) as a mail notice, was removed with mail triage (§41.3).

**Clear session** (the owner, 2026-12-10): Fishball starts over in a fresh session.

| Point | Decision |
|---|---|
| Entry | Only core's private owner reset returns a fresh session id after readiness. Public `fishballInstance.manager.clearSession()` always rejects with `wake-invalid` on today's shared manager, including for a registered QQ adapter. No session is switched. |
| Future adapter reset | The session authority would need durable proof that this exact target belongs exclusively to one non-owner principal kind. The requesting activation must own that kind's live registration and the target and ownership must still match after waits, before switching. Registration alone or apparently single-channel history is not proof. |
| A turn in flight | Cancelled without keepInbox as DSH's archive stop does (queued input is discarded), then core waits for the agent to be idle. The cancel's cause is a hook's (`fishball-clear`), not the user's, so it is not read as the owner's Stop (fishball-shared `turnOutcomeOf`) |
| Order | Stop → await idle → the record `<home>/fishball/chat.json` names a new id → fence and retire → archive → open the new session attached (as the page does). A crash after the record moves leaves the old session unarchived, never a record naming an archived session; the next clear archives it |
| Old sessions | archived ("旧会话归档"): the old manager and every other member of the workspace over the manager's folder (earlier builds' history-trim sessions are members too), with DSH's `workspaceRegistry.archiveSession(id, {stopActivity: true})`, which also stops their jobs and subagents. What hangs on the old session stays with it: no card or reminder bound to it is moved. meow-memory's dream sweep and DSH's schedules skip archived sessions; core's reminders for the old id find no owner and are not delivered (they stay due and are retried and logged like any undeliverable reminder; open question for the owner whether a clear should move or drop them). A session DSH never stored is skipped; any other archive failure is logged and retried by the next clear |
| Concurrency | An attach in flight finishes first. A failed write leaves publication and effects untouched. A successful switch supersedes suspended setup; withdrawal or retirement releases its wait. Each registration remounts only after its own disposal settles, without delaying other contributions. The switch fences the old driver binding before stopping the turn. New activations wait for the switch; notices enter the durable queue, not the old inbox. Concurrent clears share the switch; a later clear can supersede suspended replacement setup. |
| Not in core | The QQ plugin's command (qqbot-fork); the Fishball page does not follow a clear while it is open (it reads the session on open) |

Combined faults are out of scope: the local filesystem contract requires a successful rename to commit and its result to be readable. When the injected result reports success without a rename, the disk keeps the old identity, the new identity goes live, and the old session is retired and archived. When the rename commits but its acknowledgement is lost and read-back fails, the disk holds the new identity, the old identity stays live, and the old session is neither retired nor archived. Both require operator intervention, not automatic reconciliation. These are injected faults, not observed local filesystem behaviour.

Accepted limitation: direct admission is cached before classification. A classifier that synchronously pauses dispatch can still admit a record. The production classifier does not re-enter dispatch, and there is no await before the take.

## 40. A stable prompt prefix: derived tool markers, MCP first-turn gate (2026-12-12)

Two causes of prompt-cache misses (a read-only diagnosis, ~60 misses re-prefilling ~15M tokens):

| Point | Decision |
|---|---|
| Tool markers | Each connector tool's untrusted-block marker is derived, not drawn per registration: see §24's tool text row. The connector re-lists its tools on every token refresh (about hourly), which used to change every description |
| Identical re-list | registers nothing again: the façade compares what the model sees (names, descriptions, parameters) with what it registered |
| MCP first turn | the owner: "wait until all MCP services are connected before sending the first turn". Core's 'agent/created' hook for the manager's own session (DSH admits no queued input before it settles) waits until no server of DSH's MCP manager is `connecting` (manager/mcp-ready.js). A server that failed, is reconnecting, disabled or waiting for credentials does not hold it; each attempt is bounded by its `startupTimeoutMs`. The hold is on the agent's creation, so an activation (the page's open included) waits with it; it also applies to a clear's new session |

## 41. Session split (2026-12-17)

**Owner-approved breaking design, not shipped behaviour.** For the split, §§41.1–41.4 supersede conflicting singleton, tool, wake, card, heartbeat, reminder, mail, Clear and dialog rules above. No migration or compatibility path. §41.5 records the audited starting point separately.

### 41.1 Main, task and work sessions

Main talks to the owner, sends bubbles and cards, and creates and operates board tasks. Creation returns without waiting for execution. Each task, including a watch, gets one blank ordinary DSH session, not a fork or subagent. Persist its ID separately from work-session bindings. Workflow steps share it; add no concurrency quota.

Main supplies goal, checkable acceptance criteria and relevant background. Reject a batch if any required field is blank and name the field. Only the host fills the owner’s own words: the last actual owner input in this turn, including short answers, admitted card-answer content, images and files. Exclude other wake content. Use the same input for every task created in the turn; leave it empty without owner input. Store the brief on the card and send it once as the first ordinary message, without main history. Never replace own words on append or reopen.

**Implementation (S01).** `src/manager/task-session.js` `createTaskSessions(ctx, {model}).create({cwd})` creates one blank ordinary Session per call (concurrent calls are independent) and resolves to `{sessionId, handle}`. It composes like DSH's own session creation (preset resolved, directory ensured and recorded in canonical form, preset recorded in the header, model-switch notice), with no parent, seed or fork marker, on main's current model (else following DSH's default, as an ordinary session does), and never touches the manager's record or id. The preset is always core's `fishball-task` (`cordis.patch.yml`): the task tool root and the same isolated built-in compaction group as `fishball`, and nothing else. Heartbeat keep-warm and cooling compaction attach only through the manager's setup, so tasks get no extra or per-step compaction. Without DSH's preset registry, creation fails closed. Binding, first input, role setup and recovery belong to S03–S05.

**Implementation (S03).** Setup runs by role. `manager.registerSetup` runs for main only; what is registered there today (heartbeat, bubbles via `message_user`, cards, bridge, private skills, pending-request reminders) therefore reaches no task, and task card access is C01's. New `manager.registerTaskSetup(pluginId, fn)` (same caller authentication and disposal) runs only for task Sessions. Every callback gets a frozen identity as its third argument (`src/manager/roles.js`): `{role: 'main', sessionId}` or `{role: 'task', sessionId, taskId}`. The task id is the one the creator presets, never the Session id, input text or a lookup. `createTaskSessions(ctx, {model, setup}).create({cwd, taskId})` requires a non-blank `taskId` (else TypeError before any Session exists) and awaits the role setup after the preset; core composes it with the service's `setupTask` and exposes it only to the board as `fishballInstance.taskSessions.create` (board producer only, else `wake-invalid`; owner decision 2026-12-18, like `boardQueue`). The service keeps one setup ledger per Agent instance (base `SetupState`; `ManagerState` adds main's single current generation and reset handoff, `TaskState` one ledger per task Agent): a task setup never retires main's or another task's, a main reset or Clear never reaches a task, re-entry for the same instance joins its one initialisation (a different task id is a TypeError; the manager's own Session is refused), and `releaseTask` or the Agent's disposal (`handle.dispose()`) disposes only that task's scopes; a task's rejected cleanup is logged and stays with that task (main keeps its rule that a rejected release withdraws the registration). Contract types: `contracts/index.d.ts` `SessionIdentity`, `FishballRoleSetups`, `taskSessions`. A task tool is registered inside a `registerTaskSetup` callback through S02's `taskTools.register(agentCtx.tools, definition)`, which adds the bound-`taskId` check; the setup identity says which task the scope serves, the guard checks each call. Direct replies and the persona stay in the manager session's own composition.

**Q2 — Text limits.** Remove length limits on free-form answers (自由回答) and task-level notes. Keep step notes at 1,000 characters and titles at 200. Do not truncate the owner’s answer when capturing it in the brief.

Each task can read only its own card, manage its own waits, steps and watch, and submit for acceptance, not approve itself. Every Fishball call by a task must carry its bound `taskId`; reject a missing or foreign ID before any side effect. Use Fishball’s guarded work-session tools to start, follow up, read and stop. Check the task, step where applicable, target and work-session binding. Route work approvals and questions to the owning task. With `approvals.highRiskNeedsUser` on (default), a high-risk allow requires matching single-use answered-card proof; off, the task decides.

**Implementation (S02).** Every task-role tool registers through `fishballInstance.taskTools.register(tools, definition)` (core `src/task-tools.js`; contracts `TASK_TOOL`). The registered copy declares `taskId` as a required string and wraps the definition's `execute` (a definition without `execute` or a `parameters` object is a TypeError), so a model step, `ctx.tools.execute` and a direct call all pass the same check before the tool's own work: identity is the calling Agent's id (the ordinary task session), and the binding is T03's pair read through the task board port core holds (`taskIdForSession`) on each call. An absent, non-string or blank `taskId` (only an own data property counts) is refused `task-id-required`; any other id that is not exactly the caller's binding (another task's, an unknown one, an unbound caller such as main, no port, a failed lookup, no Agent) is refused `task-not-owned`. Nothing is trimmed or filled in. A refusal is a thrown HarnessError (`TaskToolRefusal`), so it fits every tool's output schema and reaches no handler, write, connector call or wake. This is only the shared identity boundary: which tools a task gets, and their own rules, are their rows' (B01, W01, C01, F06, …); each repeats the S02 negative checks when added.

**Implementation (W01).** `fishballInstance.taskTools.mountWork(tools)` offers a task scope, for every current and later target epoch, only that target's `session_start`, `session_message`, `session_read` and `session_stop` (contracts `TASK_WORK.tools`) as its connector lists them, under main's model names, each registered through the S02 guard and declaring an optional `stepId`. No session list, release, redirect or other connector tool is offered, so knowing a worker's id grants nothing. The start is the existing required task start (check, start without the task arguments, attach to the caller's task on that epoch, or stop then release). A follow-up first asks the board port's `workSession({taskId, stepId?, targetId, endpointEpoch, sessionId})` with the tool's own target epoch: only an active binding of that task to exactly that worker on exactly the call's step sends the call (a binding on a step needs that `stepId` on every call, missing or different is refused; one without a step takes none; owner, 2026-12-18), without `taskId` and `stepId`; anything else answers `WORK_SESSION_NOT_BOUND` (or the port's `invalid-input`, or `board-not-loaded` for a held port without `workSession`; with no port the S02 guard refuses `task-not-owned` first) before any connector call, a query included. The board answers from its own bindings and writes nothing. Stopping a worker is only the connector's stop: the binding and the task stay. Core's own task-role setup (`coreSetup.registerTaskSetup`, `MAIN.setupId.work`, added with W02) calls `mountWork(agentCtx.tools)` for every task Session, so each task Agent gets these tools in its own scope and main's scope is unchanged. They are core's connector tools, not board operations: B01's `TASK_OPERATIONS` stays the task's whole board allowlist. Like F06's `own_schedule_*`, they arrive only when the task role setup runs (today `taskSessions.create`, until S05 runs it on resume).

**Implementation (W02).** A task's authority on a worker is bound to the target epoch it was checked on, never to the target's id, name or the only online target. Each target epoch has its own façade and link, and retiring the epoch (removal, URL change) closes that façade, so a call held between its check and its send is refused `unknown-target` and sends nothing; the façade reads its currency again after its last pre-send await, and the stopped old link answers `disconnected` to anything past that, never dialling another URL. A start the old endpoint accepted (it answered a `sessionId`) after its façade closed (epoch retired, or runtime stopped otherwise) is refused `unknown-target`, naming the session; core then neither asks the board to attach it nor undoes it, so the replacement endpoint gets no membership read, stop or release. Core's published target list drops an epoch as soon as its runtime stops, before a renewal's durable writes. The board port's `attach` takes the start's `endpointEpoch` and refuses `TARGET_UNAVAILABLE` (field `target`) unless it is still that target's current epoch in that list, before any read; it reads membership on that epoch only and checks the epoch again inside the write, which `taskboard_attach` shares, so no binding is written on an epoch replaced meanwhile. An attach written while the epoch was current stands even if the epoch retires before core sees the answer. A reconnect of the same epoch is not a replacement.

**Implementation (B01).** Board authority is split by the setup identity, never an argument (`amenities/taskboard`, contract [Roles](docs/plugins/fishball-taskboard.md)). The board's management tools mount only in its `registerSetup` callback for `role: 'main'` and keep their per-call manager check, which refuses any other Agent `not-manager` before a close, stop, managed-session query, write or notice. Its `registerTaskSetup` callback registers, through S02's `taskTools.register`, only the operations of `src/task-entries.js` `TASK_OPERATIONS`, empty in B01 (owner decision 2026-12-18), so a task inherits no read of the board, add, Project, procedure, memo, update, attach, detach, step, watch or owner decision. Every task entry passes one guard before its work: the setup's own Agent and exactly its identity's `taskId` (else `task-not-owned`), no argument beyond `taskId` and its declared fields (so neither the main tools' `id` nor a self-declared manager flag; else `invalid-input`), and no `status` of `done` or `dropped` (`SELF_CLOSE_NOT_ALLOWED`: requesting acceptance is a task's, deciding it the owner's); the operation receives only `{taskId, …declared fields}`. B02, B03, L02, A02 and B06 add their own operations to that table.

**Implementation (B02).** The task table's first entry is `taskboard_read_own {taskId}` (`src/task-entries.js`), with no other field, so main's selectors (`taskIds`, `project`, `id`) are refused `invalid-input` by name and the read cannot name another card, a mix, a Project or the whole board. It answers `{ok: true, task}`, the card view main's `taskboard_read` computes for that task (`src/view.js` `taskView`: brief, own words, note, status, version, steps, review, block, its workers, wake, allowed moves, activity), for the verified binding only and without the board shell (revision, counts, memos, Projects, procedures, targets, watch hooks, unassigned sessions). Refusals return no record and write nothing. Dynamic context is split by role setup: the guide, live board context and post-compaction memo reminder (`src/prompt.js`) register in main's setup only and a task registers no board context, so neither its requests, its tool results nor its first request after a compaction carry another card's watch, dependencies, feedback or main's memos. Main's whole-board read and context are unchanged.

### 41.2 Cards, wakes and closure

**Q1 — Asking.** Main has native DSH `ask_user_question` as well as Fishball cards. Task sessions ask the owner only via Fishball cards in the main deck. They cannot call native ask-user. Return answers to the issuing session, not to the session displaying the deck.

**Q8 — History.** On completion of a task card answer, write the task title, question and answer into main’s durable, model-visible history without starting a main turn. A task-only record is not a fallback. Verify that an answer during idle or busy main survives restart exactly once and is available to main on its next turn. If the DSH write path cannot do this, the feature is blocked.

Separate durable pending records, deadlines, idle state and recovery by destination. A busy task cannot delay another. Direct owner messages bypass the queue. Nudges, hook release, watch triggers, all-stopped work, steps needing sessions, work events, appends and send-backs go to the owning task only. Wait on an explicit card, time, dependency or review; do not nudge a task for an unresolved wait.

**Q5 — Requirements during review.** Append in order after the brief. In `awaiting_review`, automatically send the task back to `in_progress`, close the old review and deliver the addition to the same task after its current turn. No separate owner action or main wake. Require a fresh submission.

**Q6 — Failure wakes.** Only explicit give-up or abnormal process termination wakes main for failure. No wait timeout; repeated model failures do not wake main. Main decides how to tell the owner; the task does not issue a failure card.

The other task-originated main wakes are final acceptance (batch simultaneous completions) and owner discard on the board (one notice identifying the task and the owner’s action). Submission alone does not wake main. Main’s own discard does not notify itself; retain non-waking cleanup exception reporting.

On approval retain “what to review / how to verify” without keeping the review actionable. On discard stop task activity and withdraw unanswered cards while the issuer is still bound. Close work sessions (stop, detach, release), retire task wakes and archive the task session on either closure. Main Clear must not archive tasks. Main answers questions about completed work from the task record alone and says when detail is missing.

**Q3 — Reopen.** For both discarded and accepted tasks, owner Reopen unarchives and explicitly resumes the original session ID with its history and main’s current model. Append and deliver the required owner instruction. Do not create a replacement session or recreate deleted reminders or schedules.

### 41.3 Tools, monitoring and scheduling

Use direct native calls, not PTC `run_code`, in both roles. Scope restrictions to Fishball rather than disabling unrelated presets. Check inherited and agent-local tools, including team and CUA. Leave external plugins unrestricted. Tasks may list/read private skills; main alone may mutate or reload them. Block the general DSH skill tool.

**Implementation (F04).** `fishball-core/tool-registry` is the one native registry root for Fishball scopes: the Fishball preset selects it, and an adopted manager Agent without that preset mounts it Agent-locally. It subclasses DSH's `NativeToolRegistry` and denies exact tool names (generic session control and query, subagent and OAR controls, Team, `skill`, CUA and `run_code`) on every enumeration and lookup, so inherited, Agent-local and late registrations lose both declaration and execution while external plugins resolve normally. It also retracts the denied providers' own prompt sections (empty text, so a session that admitted them earlier receives a retraction), removes their contexts (shadowing the required `subagent:identity` with an empty scoped context, because rc.2 restores required contexts after the assemble waterfall) and drops the skill catalog. DSH's public registry and unrelated presets are unchanged.

**Implementation (F04a).** The root has two entries over one class: `fishball-core/tool-registry` (main) and `fishball-core/task-tool-registry` (task), which additionally denies `ask_user_question` by the same exact-name rule, so an inherited, Agent-local or late definition is neither declared nor executable in a task scope. The role is fixed by which entry the trusted preset or Agent composition mounts, never by model input. The manager no longer adds a `tools.restrict` deny, so main's request declares the preset's native ask-user and its calls reach DSH's `userQuestions` service. No task preset ships yet: task-session creation (S01/S03) must compose task sessions with the task entry, since the default `fishball` preset mounts main's root and so grants main's permissions; their acceptance checks must cover this.

**External monitoring — owner decision.** Task sessions can write scripts and use the command line to check external state themselves. This overrides the blanket shell and script-writing restrictions for tasks, not main. Main gets neither capability. Create the watch and its session before arming; the task writes its hook, checks the external state when due, responds and rearms or proposes discard. Neither host-side polling on its behalf nor dropping external monitoring is an acceptable fallback. Verify that a task can write and run a check against a changing fixture while main cannot.

Follow main’s model and effort for open tasks after the current turn; use the new model’s default if the effort is unsupported. Use built-in DSH compaction, no inter-step compaction. Only main has the fixed keep-warm heartbeat; remove `heartbeat_focus` and its store, not cooling compaction.

Remove mail-triage without replacement and remove Fishball’s reminder tools, queue source and store access. Leave old reminder files untouched. Use DSH’s scheduler with Fishball tools scoped to the creating session for reads and writes; no second clock or store. DSH delivery bypasses the Fishball queue. Keep other child restrictions.

**Implementation (F02).** Core has no mail hooks: no mail wake policy, status, Stop or Resume members on `manager`, no mail wake source, no tool guard or prompt section for mail exposure, and no mail recovery, migration or publish-time preparation. `WAKE_ORIGIN.mail` stays in fishball-shared only so stored records and old history decode; it is not extension-reachable, so the mail producer's `enqueueWake` and `notify` are refused `wake-invalid` rather than passing as plugin notices. Start-up skips the journal's mail rows and owner-Stop record like other retired rows; the driver still never hands a stored mail record to the model. The general pre-queue import (`legacyEvidence`, `importLegacy`, removal of imported parked copies) runs in the session's `prepareRestored` hook, the restored-input housekeeping drops parked pre-queue mail-triage notices before release so none is admitted, and recovery no longer activates the manager for old rows. Packaging is F08.

**Implementation (F08).** `amenities/mail-triage` (`fishball-mail-triage`) is deleted with its assets, tests and settings-kit copy. No workspace list, lockfile record or link, package manifest (the release integration package included), client-stamp copy, release inventory or patch row names it, and its only third-party dependencies (`imapflow`, `mailparser` and what only they pulled in) left the lockfile. Nothing replaces it: its row, settings, rules tools and watcher move nowhere. Two literals of its id stay on purpose, as history decoders, not handlers: fishball-shared's `WAKE_PRODUCER` maps it to `WAKE_ORIGIN.mail` (see F02), and the Fishball page's hidden-input pattern keeps old mail notices out of the chat; that pattern's owner is now the `WAKE_PRODUCER` key.

**Implementation (F06).** Both Fishball roots deny DSH's stock `schedule_create`, `schedule_list`, `schedule_view` and `schedule_edit` (Host-wide by id, able to target new sessions) by exact name, guidance included. In their place `src/schedule/` gives both roles `own_schedule_create`, `_list`, `_view` and `_edit` over DSH's one `ctx.schedule` and its native rrule: main's copies through core's main role setup (`registerSetup`), a task's through its task role setup (`registerTaskSetup`, S03) behind the S02 bound-task guard, so a task Session gets them exactly when its role setup runs: today only on `taskSessions.create`. A task Session resumed outside it (a restart, or DSH loading it to deliver one of its schedules) has no task setup and so no `own_schedule_*` (fail closed) until S05 runs the task role setup on resume. The calling Agent's session is always the operator and the target; any undeclared argument (a target, a session, an operator) is refused, so neither role can choose a new or another session on create or edit. A successful create stores only a credential, schedule id → creating session, in core's `fishball_core_schedules` domain; no schedule data is copied. Ownership is that credential, never a known id, a matching target or `involvedSessionIds`: list and its counts include only credentialed schedules still targeting the caller, and view and every edit recheck credential, current target and caller first, pinning the checked revision (`expectedUpdatedAt`) so a later change makes DSH answer `schedule_conflict`. Anything else, unknown, foreign, made outside these tools, deleted or retargeted, is one refusal (`schedule-not-owned`) that does not reveal whether the id exists. Archive, paused-schedule retention and delivery stay DSH's; the global schedule UI stays off. Accepted limits: a credential is removed only by a delete through these tools, so ids DSH removes itself (forced archive, ended-task cleanup) leave an inert row (ids are random, so it never authorizes anything); if saving a credential fails, the create is deleted again, and a failure of that too is only logged with the schedule id. The stock tools' "only at the user's explicit request" guidance is not carried over; role wording is P01's.

### 41.4 Dialog and troubleshooting

**Q4 — Motion covers rows 1–14.** Include Fishball and owner bubbles, readiness, visible removals, drawer/sheet, status, card stack, language, streaming, scrolling and input (1–10), plus branding (11), target strip (12), board (13) and settings (14). Remove the process fold and all process lines (3), not the eligible final-reply bubble. Use the card springs as the reference for live changes. Do not replay on refresh, history load or scroll remount. Reduced motion goes directly to the end state; preserve focus, keyboard behaviour, screen-reader output and scroll anchoring.

**Row 10 — owner decision (2026-12-18, U06).** The page shows no token stream: DSH streams into its assistant-step process rows, which row 3 removes, so Fishball’s live output is whole bubbles, each entering once (U02/U03), consecutive bubbles of one turn included. Fishball adds no motion of its own to typing or scrolling: DSH’s editor, its bottom-follow and its “to bottom” control are that feedback, and Fishball’s motions never move the conversation’s scroll position, touch the composer or replay on a replaced window, refresh or remount. A replacement of the same Session’s event window (reconnect, the window DSH buffers when the view is left, a mid-turn assistant rebaseline) keeps the replies already shown and only re-reads the session route; a null boundary in the answer for the same Session (not yet published while core activates) keeps the known one, and only another Session or event source clears it.

**Q7 — Troubleshooting.** Show only the latest report on the board, not an embedded process transcript. Selecting it opens the corresponding task session, where the owner can speak directly to that session. This is owner navigation, not permission for main to read task history. An owner-initiated message is distinct from a task asking a question under Q1.

### 41.5 Corrected baseline for the split

These are source findings at `22e4c8eba` with DSH `0.3.0-rc.2`, not runtime test results. C = `dsh-fishball/packages/core`, B = `amenities/taskboard/src`. Numbers below match the readiness report.

| ID | Starting behaviour and implementation reference |
|---|---|
| W01 | `91e03aa` and `72fef95` are ancestors. `53d84c888` replaced the old manager-idle scheduler with board fact publication. Do not reapply either fix. |
| W02 | `AGENTS.md:27` says to update the approved design when a spike or the user changes it. Design before code is the order chosen for this work. |
| W03 | `C/src/events/wake.js` classifies connector events. `C/src/wake-queue/{queue,driver}.js` batch the eligible set; 10 s is the default quiet window, 20 a legacy constant, not an active cap. |
| W04 | `B/wake.js:171–195` checks eligibility including running, waiting and unknown states. `B/board-context.js:340` sends wakes to the manager, not a task session. |
| W05 | Cards store session IDs but `C/src/asks/questions.js:190,406` and `C/ui/client.asks-model.js:35–44` admit/display only current-manager cards. Registration alone cannot route answers. |
| W06 | `B/tools.js:16–30`: `taskboard_add` takes a project and a work-task array of `{title, note?, status, block?, procedure?}`. A block requires a hook. Watch creation is separate. |
| W07 | `B/tools.js:23`: updating `note` replaces it. Ordered append is new. |
| W08 | `B/constants/statuses.js:1–34`: `waiting` describes a managed session, not a task status for card answers. Tasks have `blocked` and `awaiting_review`. |
| W09 | `B/owner.js:38–42,243–245` requires a nonblank single-line reopen instruction. There is no no-note case. |
| W10 | `dsh-workspace/src/index.ts:543–554`: unarchive removes the flag only. It does not validate the log, load an agent or start a turn. |
| W11 | `B/owner.js:242–253` handles owner Reopen for both `done` and `dropped`; the manual transition table alone does not implement it. |
| W12 | `B/board.js:60–83,188–235` rejects watches in ordinary add; `B/watch-runner.js:169–219` uses a subagent to author a hook for combined save/arm. Unarmed watches are representable (`B/owner.js:23–26`). |
| W13 | `B/prompt.js:99–114` already supplies the live board as required dynamic runtime context, separate from the fixed guide. |
| W14 | Owner discard records `wake: false` in `B/close.js:68–74` (`closeRecord`), not in the task mutation module. |
| W15 | `B/close.js:23–35,68–74` distinguishes cleanup exceptions but reports them as non-waking context, not a self-wake. |
| W16 | Fishball reminders include `C/src/manager/{reminders,reminder-schedule,reminder-tools}.js` plus startup, recovery, queue, persona and direct-reply integration (`C/src/main/index.js:272–304,382–400`). |
| W17 | rc.2 uses `schedule_create` with `rrule`, not `recurrence`, plus `schedule_list`, `schedule_view`, `schedule_edit`. Stock targets include `this_session`, `new_once`, `new`; there is no self-only switch. |
| W18 | `dsh-schedule/src/index.ts:344–361`: active matching schedules can prevent ordinary archive. Forced archive with `stopActivity: true` deletes applicable active schedules; paused/ended schedules are distinct. |
| W19 | `C/cordis.patch.yml:21–37` disables host rows and shipped presets. Omitting a preset plugin does not block host-inherited or dynamically registered agent tools. |
| W20 | `C/src/manager/ptc.js:2–28` and `session.js:184–195` select the registry programmatically, defaulting to PTC. Removing a preset row alone cannot remove `run_code`. |
| W21 | `C/cordis.patch.yml:111–115` mounts native ask-user, but `C/src/manager/session.js:189–192` denies `ask_user_question` on the manager. Q1 requires changing effective access. |
| W22 | `C/cordis.patch.yml:21,78` disables `schedule` and `ui-schedule` separately. These are core patch rows, not a scheduler cut in the child launcher overlay. |
| W23 | Staging UI locations are below. The earlier offsets were from a different revision. |

Staging row map (`C/ui/fishball-page/client.js` unless qualified):

| Row | Location |
|---|---|
| 1–3 | `MessageNodeView` 937–947 and registration 1636–1652; owner styles 437–447; fold constants 242–260, implementation 951–1080 and mount 1653. |
| 4–6 | Visibility 408–411 and `markReady` 1435–1446; `mountRemovals` 465; drawer 517, sheet 569, closed-drawer transition rule 375. |
| 7–10 | `navStatus` 1538/1698; `C/ui/client.asks-motion.js:1–44`; language 1149–1167; streaming, scroll and input are DSH-owned. |
| 11–14 | `C/ui/client.brand.js:308–321`, `C/ui/client.strip.js:239–245`, `amenities/taskboard/client.board.js:323–337`, `C/client.settings-kit.js` and `C/ui/client.entries.js:110–126`. Board and settings extend beyond `C/ui`. |

### 41.6 Work breakdown and acceptance

Each row is one review decision, not a claim of completion. **Needs** names direct prerequisites; **Needed by** names direct consumers. A dash means none. A row with unmet prerequisites is **blocked for acceptance** until those results exist. Read across groups, not in numeric order. Serialize edits to the same file even when checks are independent. Q01–Q03 are queue work; Q1–Q8 are owner decisions.

For each ID record the revision, reproducible test or steps, expected and observed results and a verdict. Use an isolated DSH 0.3.0-rc.2 test home and the repository browser skill for UI evidence. A and B are distinct tasks with distinct session IDs. Seed unrelated state for a component check; never mock the behavior being accepted. For “no wake”, inspect pending records and turn starts through idle and the next quiet window, not just visible bubbles.

**Open runtime gates.** Run R01–R11 first using isolated fixtures, not the finished feature. A reproducible negative result completes the investigation but does not pass the capability check. Block its listed consumers until an owner-compatible path passes the same check. No task-only history, new replacement session, host polling, disabled monitoring or model-failure threshold substitutes for a failed check.

**Not standalone:** U07 and E01–E03/E06–E07 require their listed features together; a component test cannot pass them. E04–E05 require provider/usage evidence, not a performance target. E06 needs ten cases with expected outcomes fixed before the run. E07 needs the actual integrated diff, affected-package results, browser evidence and independent review. No run results are asserted here.

#### Runtime checks — open until observed

| ID | Purpose | Needs | Needed by | Acceptance criteria: action and observable result |
|---|---|---|---|---|
| R01 | Prove same-ID recovery | — | S05 | Stop an ordinary session containing a marker. Restart the isolated host and resume by ID. One follow-up sees the marker under that ID; no child or replacement session appears. |
| R02 | Verify archive admission | — | L03 L06 | Archive a marked session with activity stopped. Delivery via the proposed Fishball path fails while archived. Unarchive, explicitly resume and deliver once; the same ID retains the marker. |
| R03 | Find a silent history write (Q8) | — | C05 | Write distinct Q&A markers while main is idle and busy. After restart, inspect the next model request: each marker occurs once, with no turn started by either write. A pending inbox entry or log-only event fails. |
| R04 | Check attachment portability | — | T06 | Pass an admitted image and text file to another ordinary session. Before and after restart it identifies the image and reads a marker inside the file without reusing an upload receipt. |
| R05 | Verify effective role restrictions | — | F03 F04 | On two native role fixtures and one ordinary preset compare declarations and actual calls. Direct permitted calls succeed, Fishball rejects PTC, CUA and team calls, and the control preset is unchanged. |
| R06 | Prove scheduler isolation | — | F06 | Use a candidate wrapper over DSH scheduling. A can manage its own schedule; B cannot list, view, edit or delete it. Attempts to target another or new session leave scheduler state unchanged. |
| R07 | Check schedule retirement | — | L03 L06 | Fire a schedule at a busy session and observe next-turn delivery. Force archive with active and paused schedules; record surviving IDs, confirm active matching schedules are removed and no archived turn starts. |
| R08 | Prove task-only monitoring | — | A03 | A task-role fixture writes and runs a script against a changing test endpoint and reports both values. The same write and shell actions fail in main. Host polling or a disabled check fails. |
| R09 | Distinguish live UI from history | — | U01 U03 U06 | Record rc.2 observations for user rows, streaming, composer, scroll and disclosure. For each, identify how to distinguish live changes from refresh and remount, with a replayable example and mark unsupported cases as failures. |
| R10 | Verify direct owner access (Q7) | — | U13 | From an owner UI fixture select a known non-main session and send a marker. Only that session receives it. Switching back restores main without copying the task transcript. |
| R11 | Identify abnormal termination (Q6) | — | L12 | Compare an abnormal exit with normal completion, owner stop, archive and repeated model errors. Capture a host signal attributable to the affected task session that distinguishes abnormal exit from all controls. |

#### Design handoff and platform changes

| ID | Purpose | Needs | Needed by | Acceptance criteria: action and observable result |
|---|---|---|---|---|
| D01 | Keep the breaking design traceable | — | D02 D03 | Compare §§41.1–41.5 to the owner decisions: locate Q1–Q8, task-only monitoring and all W01–W23 baseline corrections, with no task-only Q&A fallback. |
| D02 | Make board authority reviewable | D01 | T01 B01 | Check [the board contract](docs/plugins/fishball-taskboard.md) for one valid and one rejected creation example, the bound task actions, and transitions for review, discard, watch and both reopen paths. No task can approve itself. |
| D03 | Define the motion checklist | D01 | U01 U02 U03 U04 U05 U06 U08 U09 U10 U11 | For each row 1–14 list its trigger and expected normal/reduced outcome using §41.4 and U01–U11. Mark row 3 absent, row 8 using the existing card springs and history remounts unanimated. |
| F01 | Retire the reminder engine | — | F06 | Start with a sentinel reminders file. File-access tracing shows zero reads or writes; no Fishball reminder timer, tool implementation or wake source registers. |
| F02 | Remove mail-only core hooks | — | F08 | Start without a mail producer. No mail policy, recovery or wake source registers; a non-mail board fact still reaches the queue. |
| F03 | Remove PTC selection | R05 | F04 | In fresh native composition call a registered Fishball tool directly. No PTC switch or callable run_code remains. |
| F04 | Scope tool policy to Fishball (Q1) | F03 R05 | S01 | Repeat R05 on Fishball presets. Main can invoke native ask-user, task cannot. A sample external plugin remains callable on both; general DSH skills and generic session control are refused. |
| F05 | Enable the child scheduler | — | F06 | Compare child host rows before and after: DSH scheduling is available, nested instance remains off and no unrestricted schedule UI is enabled. |
| F06 | Restrict schedules to their creator | F01 F05 R06 S02 Q03 | L07 L08 P01 | Repeat R06 via main and task tools, including create/edit with new-session targets. One valid firing reaches only its creator and adds no Fishball wake record. |
| F07 | Remove heartbeat focus | — | S03 | Trigger two eligible heartbeats: same keep-warm text, no focus tool or file access. The existing cooling threshold still invokes compaction. |
| F08 | Remove mail-triage packaging | F02 | E07 | Workspace and package inventories omit mail-triage; starting the bundle loads neither the amenity nor a replacement mail handler. |

#### Brief, identity and independent delivery

| ID | Purpose | Needs | Needed by | Acceptance criteria: action and observable result |
|---|---|---|---|---|
| T01 | Reject incomplete briefs atomically | D02 | T03 T05 | In a two-item batch omit or blank each of goal, criteria and background in turn. Error names the field; zero records are created. A valid batch stores both briefs. |
| T02 | Preserve long task notes (Q2) | — | E07 | Round-trip a 2,001-character note with its last character intact. Titles of 200 and step notes of 1,000 pass; 201 and 1,001 respectively fail. |
| T03 | Persist task-session identity | T01 | S02 | Store distinct session IDs for A and B. Attach then detach a work session and reload the board; each original task-session ID is unchanged. |
| T04 | Extract owner content only | — | T05 C08 | Feed a typed reply, a mixed wake containing a card answer, and a subsequent schedule-only turn. Outputs equal the last typed text, answer blocks alone, and empty content respectively. |
| T05 | Prevent forged own words | T01 T04 | S04 | Inspect the creation schema: no own-words parameter. Create three tasks on “yes”; all store exactly “yes”. A heartbeat-created task stores empty content, not an earlier answer. |
| T06 | Carry attachments into the task | R04 S04 S05 | E07 | Create from the R04 message. Compare the card and first task input to the admitted parts; repeat the image and file checks from the task after restart. |
| S01 | Create blank ordinary task agents | F04 | S02 | Create nine ordinary task fixtures with a marker only in main history. All have distinct IDs, no parent or copied marker and built-in compaction; no step-specific compaction runs. |
| S02 | Enforce bound task IDs | S01 T03 | F06 S03 W01 | Use a registered test tool. Omit taskId, then supply B’s ID from A. Neither call reaches its handler. A’s ID reaches it once. Repeat for every Fishball task tool as it is added. |
| S03 | Separate main and task setup | S02 F07 | Q03 B01 K01 C01 A03 | Compose main and two tasks. Only main registers bubbles and heartbeat; each task setup runs once against its own identity. |
| Q01 | Separate durable wake identities | — | Q02 | Store the same source/key for A and B, settle A and reload. B remains pending and A does not replay. |
| Q02 | Separate idle clocks | Q01 | Q03 | With a fake clock, hold A busy and enqueue on A and B. B fires on its own deadline; A retains its deadline and fires once when idle. |
| Q03 | Deliver to the selected session | Q02 S03 | F06 S04 B04 W03 C02 L02 L06 | Admit a direct owner prompt while A and B have queued markers. Main receives the prompt without a queue entry; each task receives only its marker once. |
| S04 | Hand off without blocking main | Q03 T05 | T06 S05 S06 S07 B06 L05 L12 A01 U12 E01 E02 E04 E05 | Hold the first task turns open while main creates A and B. Creation returns before either finishes. Each ID receives its own brief as its first ordinary input. Inspect the next request after compaction: no pinned or resent brief. |
| S05 | Resume only due tasks | S04 R01 B04 | T06 L07 L08 L09 | Restart with A waiting on an unresolved hook and B due. B receives one pending input under its original ID, A starts no turn, and neither receives a second brief. |
| S06 | Protect tasks from main Clear | S04 | E03 | Clear main with two open tasks. Main changes ID; both task IDs still accept messages and retain their pre-clear history. |
| S07 | Synchronise model and effort | S04 | L07 L08 | Verify initial model and effort match main. Switch while A is busy and B idle to a model lacking that effort. A finishes unchanged; both next requests use the new model and its default effort. |

#### Board, work sessions and skills

| ID | Purpose | Needs | Needed by | Acceptance criteria: action and observable result |
|---|---|---|---|---|
| B01 | Separate board authority | D02 S03 | B02 B03 B06 L02 A02 P01 | Compare role manifests: main can create and administer projects; tasks lack general board reads, unrestricted updates, arbitrary attachment and owner decisions. |
| B02 | Read only the bound card | B01 | E02 | A reads its brief, notes and progress. Requests for B or for all tasks return no records; a before/after board comparison shows no writes. |
| B03 | Permit only explicit waits | B01 | B04 | A can block itself with one time or dependency hook. Zero hooks, two hooks and changing B are rejected without mutation. |
| B04 | Route board facts | Q03 B03 | S05 B05 B07 A04 | Release a time hook, resolve a dependency, stop the last worker and expose an unstaffed step in separate A fixtures. Each eligible fact reaches A once, never B or main. |
| B05 | Avoid idle wake loops | B04 | C04 | Finish a turn with runnable unattended work: one nudge to A. Repeat with an unresolved dependency, future time or active review: none after advancing the clock short of release. |
| B06 | Append without replacing the brief | B01 S04 | L10 | Append X then Y during a busy task. The card and next input contain X then Y after the original brief; own words stay unchanged and main gets no wake. |
| B07 | Share one task agent across steps | B04 W01 | E06 | Advance a two-stage workflow. Each new worker binds to the correct step, missing or foreign step IDs fail, and the task-session ID never changes. |
| W01 | Confine work-session management | S02 | B07 W02 L03 L06 | A starts an auto-bound worker, sends a marker, reads its result and stops it. With A’s valid task ID, targeting B’s worker sends no connector call. |
| W02 | Reject stale target authority | W01 | W03 | Change endpoint epoch between lookup and dispatch. The operation fails and no request or binding reaches the replacement endpoint. |
| W03 | Route work events by binding | W02 Q03 | W04 C06 | Simultaneously send marked approval, question and result events from workers on A and B. Each marker reaches only its owning task; main starts no turn. |
| W04 | Keep request reminders local | W03 | E02 | Leave A’s request pending through turn end; only A gets the reminder. Answer it and end another turn; no repeat. |
| K01 | Keep private skill writes on main | S03 | P01 | Main creates a private skill. A can list/read it but cannot create, update, delete or reload; main retains all four operations. |

#### Cards and approvals

| ID | Purpose | Needs | Needed by | Acceptance criteria: action and observable result |
|---|---|---|---|---|
| C01 | Bind question issuers | S03 | C02 | Issue a Fishball card each from main, A and B. Inspect three distinct issuer IDs; A cannot withdraw B’s card. |
| C02 | Deliver answers exactly once | C01 Q03 | C03 C04 C05 C06 C07 | Answer A and B in reverse order and retry both submissions. Each issuer receives its own answer once; stale versions fail, main starts no turn. |
| C03 | Show multiple issuers together | C02 | C08 U07 E02 | From main’s deck answer B while A stays pending. B alone resumes and A’s card remains answerable after refresh. |
| C04 | Wait without polling the owner | C02 B05 | E03 | Leave a card unanswered across idle checks and a simulated long delay. No nudge, timeout or failure wake occurs. Answer it and observe one continuation. |
| C05 | Keep main informed silently (Q8) | C02 R03 | E02 | Repeat R03 with actual completed task answers and a retried submission. Each title, question and answer occurs once in main’s next model input; no main turn starts on completion. |
| C06 | Enforce approval proof | C02 W03 | E02 | With default settings, high-risk allow rejects absent, foreign, mismatched and spent proof; matching proof succeeds once. With the switch off, the owning task decides without a card. |
| C07 | Withdraw before closing | C02 | L06 U07 | Withdraw A’s unanswered questions while A is bound. Reload: no A questions remain, late submissions fail and B’s card is intact. |
| C08 | Preserve free-form answers (Q2) | C03 T04 | E07 | Submit a multiline answer exceeding the former cap (record the boundary; use 10,000 characters if none existed). Compare composer, delivery and extracted answer byte for byte including a final marker. No length cap in UI or schema. |

#### Review, closure and recovery

| ID | Purpose | Needs | Needed by | Acceptance criteria: action and observable result |
|---|---|---|---|---|
| L01 | Retain acceptance evidence | — | L03 | Approve a seeded review and reload. Both review fields remain readable; neither owner decision button is active. |
| L02 | Return review feedback to its issuer | B01 Q03 | L03 L10 | A submits, owner sends back, A resubmits. Feedback reaches A alone, main never wakes and self-approval is refused. |
| L03 | Archive on approval | L01 L02 R02 R07 W01 | L04 L07 L13 | Approve A with a bound worker. It is stopped, detached and released, A is archived, and a queued A wake cannot start it. |
| L04 | Batch completions | L03 | L09 E01 | Approve two tasks inside one quiet window. Main receives one turn containing both IDs exactly once and no worker transcript. |
| L05 | Report explicit give-up (Q6) | S04 | E07 | Explicit give-up creates one main wake with task ID, title, reason and progress and no failure card. Repeated model errors or elapsed waiting time create none. |
| L06 | Close discarded work safely | C07 W01 R02 R07 Q03 | L08 L11 | Discard a running A with a pending card. Trace activity stop, withdrawal before ownership retirement, worker stop/detach/release and archive. No outstanding wake restarts A. |
| L07 | Resume an accepted task | L03 S05 S07 F06 | E03 | After restart reopen an approved task with an instruction. Same ID, history, current model and unchanged own words; instruction appended and delivered once, fresh review required, deleted schedules absent. |
| L08 | Resume a discarded task (Q3) | L06 S05 S07 F06 | E03 | Repeat reopen after discard and model change. Original ID and marker return with the new model and instruction, unchanged own words and no recreated schedules. |
| L09 | Recover an interrupted close | L04 L11 S05 | E03 | Restart between worker closure and archive for approval and discard separately. Recovery completes each archive with one terminal notification and no resurrected pending cards. |
| L10 | Return appended reviews (Q5) | B06 L02 | E07 | Append during review without pressing Send back. Old review is unusable, status becomes in_progress, A alone receives the addition and must submit a new review. |
| L11 | Distinguish discard initiators | L06 | L09 | Owner discard sends main one fact naming A and the board action. Main-initiated discard sends none, even when cleanup exceptions are recorded as context. |
| L12 | Report abnormal exits (Q6) | R11 S04 | E07 | Inject the identified abnormal exit for A. Main receives one failure notice and no task failure card. Repeat the R11 controls: no failure notice. |
| L13 | Keep completed history private | L03 | E07 | Ask main for a marker present only in an archived transcript. Main uses the board and reports missing detail. Trace shows no task transcript query, restore or reopen. |

#### Watch and role instructions

| ID | Purpose | Needs | Needed by | Acceptance criteria: action and observable result |
|---|---|---|---|---|
| A01 | Start watches before arming | S04 | A02 | Create one watch. One unarmed record and one task session exist before any hook is written; no temporary author subagent appears. |
| A02 | Bind watch authorship | A01 B01 | A04 | A arms its own watch with a valid timer hook. Attempts by B to overwrite it fail and the original arm remains. |
| A03 | Let tasks check external state | R08 S03 | A04 P01 | Repeat R08 with the shipping task and main roles. Trace script creation and command execution to the task itself, with no host-side substitute or PTC transport. |
| A04 | React and rearm in the same watch | A02 A03 B04 | E06 | Trigger a watch against the changing fixture. Its original session checks, reacts and rearms once; a second trigger reaches that same ID. Neither main nor B gets a turn. |
| P01 | Keep role instructions consistent | B01 K01 F06 A03 | E01 | Compare model requests to actual tool lists. Main directs work via task creation; task instructions name only own operations and cards. Neither recommends PTC, old reminders or heartbeat focus. |

#### Dialog and owner navigation

| ID | Purpose | Needs | Needed by | Acceptance criteria: action and observable result |
|---|---|---|---|---|
| U01 | Remove process disclosure (3) | D03 R09 | U07 | Run a tool turn with an eligible final answer but no explicit bubble. Exactly one answer bubble appears; neither mouse nor keyboard exposes process lines. |
| U02 | Animate Fishball replies (1) | D03 | U07 | Insert a reply: one entrance. Refresh and remount: none. |
| U03 | Animate owner messages (2) | D03 R09 | U07 | Send a new owner message: one entrance. Scroll the same row out and back: none. |
| U04 | Animate visible chrome (4–6) | D03 | U07 | Observe readiness, a visible removal and drawer/sheet open and close. Each live change animates; no hidden DSH control or foreign session flashes. |
| U05 | Animate status and language (7, 9) | D03 | U07 | Change status and then language. Each substitution animates once; initial preference loading does not replay it. |
| U06 | Preserve interaction during motion (10) | D03 R09 | U07 | Stream a reply while typing and scrolling up. Live bubbles enter once each; typing and scrolling stay host-owned (row 10 decision, §41.4): no Fishball motion on them, no per-token entrance restarts, lost text, replay or jump to bottom. |
| U08 | Animate branding (11) | D03 | U07 | Change live brand state. One transition occurs; initial page load does not replay it. |
| U09 | Animate the target strip (12) | D03 | U07 | Change target status. Its label transitions once without changing selection. |
| U10 | Animate board updates (13) | D03 | U07 | Change a task’s status and remove another visible card. Both live changes animate; returning to the board does not replay them. |
| U11 | Animate settings (14) | D03 | U07 | Toggle a setting by keyboard. State animates once, persists on return and leaves focus on the control. |
| U12 | Show the latest report (Q7) | S04 | U13 | Publish two distinct reports on A and one on B. After reload each board entry shows only its own latest report, without a transcript. |
| U13 | Open the right conversation (Q7) | U12 R10 | E07 | Select A’s report. Send a marker as owner; A receives it exactly once, B and main receive nothing. Return to main and verify its conversation is intact. |
| U07 | Verify all dialog rows (Q4) | U01 U02 U03 U04 U05 U06 U08 U09 U10 U11 C03 C07 | E07 | Record each row 1–14 in both motion modes, including answering and withdrawing cards (8). Require visible live transitions in normal mode (except removed fold and row 10’s host-owned input and scrolling), immediate final states in reduced mode, no replay, focus loss, duplicate announcements or scroll drift. |

#### Integrated checks and observations

| ID | Purpose | Needs | Needed by | Acceptance criteria: action and observable result |
|---|---|---|---|---|
| E01 | Prove the minimal handoff | S04 L04 P01 | E06 | Create, execute and approve a task without questions. Only creation and completion appear as task events in main; first task input has no main history. |
| E02 | Prove concurrent isolation | C03 C05 C06 W04 B02 S04 | E06 | Interleave two workers, cards and proof submissions. Compare event IDs and connector calls: no cross-delivery, foreign proof or mismatched task accepted. Main gets silent Q&A only. |
| E03 | Prove lifecycle continuity | L07 L08 L09 C04 S06 | E07 | Restart separately during work, waiting and review, then exercise both reopen paths and interrupted closure. Original task-session IDs persist; no lost or duplicate admissions, waiting/review stays idle until release, each terminal fact reaches main once. |
| E04 | Measure cross-task cache reuse | S04 | E07 | Compare two fresh tasks with identical prefixes on DeepSeek and oMLX. Report provider, model and cache counters per request, or document which metric/provider is unavailable. No hit-rate target. |
| E05 | Measure task cost | S04 | E07 | For a marked task, report separate main and task turn and token counts reconciled to the session usage events. Missing counters block the measurement. |
| E06 | Assess handoff quality | E01 E02 A04 B07 | E07 | Run ten representative cases including watch, workflow, questions and review. Record brief, expected outcome, observed outcome and missing context per case. This accepts evidence, not a success-rate target. |
| E07 | Decide feature readiness | F08 T02 T06 C08 L05 L10 L12 L13 U13 U07 E03 E06 E04 E05 | — | On the integrated candidate, verify package selection against the full feature diff, then run `npm run test:changed` in an isolated environment. Require exit 0, passing required rows, browser evidence and independent review with no unresolved blockers. |
