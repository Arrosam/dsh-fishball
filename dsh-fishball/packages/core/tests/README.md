# fishball-core's tests

fishball-core's own tests ([docs/testing/README.md](<../../../docs/testing/README.md>)): one entry file per
area, each registering its cases once on the current DSH. They reach only core's own files,
`fishball-test-helpers/*` and, by name, core's dependencies and peers; nothing of fishball-ui (nested in
`../ui`, its own package with [its own tests](<../ui/tests/README.md>)) is loaded. Shared modules of
several areas are in [support/](<support/README.md>).

```bash
node scripts/test.mjs fishball-core                 # every entry file
node scripts/test.mjs fishball-core --list          # the entry files, nothing run
node scripts/test.mjs fishball-core --file=events   # one entry file
node scripts/test.mjs fishball-core --against=<ref> -- --test-name-pattern=<ID>
```

## Areas

Counts are the pre-merge baseline for entries present before the staging port. See the
[staging supplement](<../../../docs/testing/inventory/staging-f8bcb158.md>) for added cases.

| entry | area README | what it covers | case-id prefixes | cases |
|---|---|---|---|---|
| `asks.test.mjs` | [asks/](<asks/README.md>) | ask cards: `ask_user` per target, the card store, answers committed once, settlement, startup reconciliation, the two routes, failed writes | ASK-*, PLAT-UC-07, MULTI-ASK-*, RFIX-F12-*, CARD-COMPOSER-* / CARD-REFUSED-* (the native-composer change, R7, 2026-12-11), ATTACH-* (the composer's images and files with a card answer, CORE-1…5, 2026-12-11: 81 cases; the entry registers 346 now) | 108 |
| `bridge.test.mjs` | [bridge/](<bridge/README.md>) | the façade: offered tools and names, call gates, X12 bridge, X8 attention, `attachment_read` as an image | EXT-UC-02/04, EXT-DT-03, F-FACADE, K2-AMEND-1, RFIX-F13-* | 58 |
| `child-plugins.test.mjs` | [child-plugins/](<child-plugins/README.md>) | which mode row core's patch turns on, instance-run child or standalone (DESIGN §28) | CP-R1-01…09 | 7 |
| `contracts.test.mjs` | [contracts/](<contracts/README.md>) | `contracts/` against the vendored connector K1/K2 and DSH's grammars; no generated schema | K3a-*, K3a-MULTI-*, K3a-MULTI-SEC-*, OWN-ARCH | 99 |
| `events.test.mjs` | [events/](<events/README.md>) | interception, acceptance ledger, one wake per event, presenter retry, crash recovery, per-target tuples, wake batching | EVT-*, MULTI-EVT-*, RFIX-F11/F14-*, WAKE-EVT-*, TURN-OBSERVER, R3-CORE-* | 116 |
| `icons.test.mjs` | [icons/](<icons/README.md>) | core's and its members' package icons: DSH's reader, SVG, self-containment, light/dark render, ICON-SET family | PI-* | 43 |
| `identity.test.mjs` | [identity/](<identity/README.md>) | identity and pairing against a fake connector | AUTH-*, NAME-*, HOST-UC-04, TOKEN-REVOKED, OWN-NAME | 30 |
| `link-save.test.mjs` | [link-save/](<link-save/USE-CASES.md>) | saved credentials and Connect over DSH's real credential store and authorization | REM-UC/ST-*, FLS-*, EFIX3-LS-*, MULTI-CRED-*, RFIX-F01/F10/F16-* | 54 |
| `link.test.mjs` | [link/](<link/README.md>) | the MCP link: target URL classes, status, drop and return, where the secret may go, client-import failures | REM-UC-02, REM-EP-01, REM-DT-01, F-LINK, LNK-FIX3-*, RFIX-F02/F03/F04-* | 40 |
| `manager.test.mjs` | [manager/](<manager/README.md>) | the manager session: retired reminder tools, singleton, generated identity, model, review fixes, Watchdog persona, clear (session.clear and manager.clearSession) | MGR-REM/SET/ID/MOD-*, RFIX-F05/F06/F09/F18-*, WD-PERSONA-*, CLR-* | 264 (+51 CLR) |
| `mail-removed.test.mjs` | [manager/](<manager/README.md>) | F02 (DESIGN §41.3): mail triage removed without replacement. Cold start without a mail producer (no mail member, prompt section, guidance or tool denial; a board fact is queued as origin board; the mail producer is refused wake-invalid), restarts over journal, queue and log mail traces (no mounting, import, delivery or turn; ordinary rows recover once), a parked pre-queue mail notice dropped on restore (native open and activation), and a guard-less host resuming mail history | F02-R1-EP-01, F02-R1-ST-01/02, F02-R1-DT-01, F02-R2-ST-01…04, F02-R3-EP-01, F02-R4-DT-01 | 5 |
| [direct-reply.test.mjs](direct-reply.test.mjs) | — | Manager chat cutover, first-run prompt and eligible final replies | — | 7 |
| [role-setup.test.mjs](role-setup.test.mjs) | — | S03 (DESIGN §41.1): role-separated initialisation. roles.js identities; the manager service's main and task setups (in process: once per Agent instance, re-entry, release, Agent disposal, late registration, withdraw, unload, throwing callbacks, rejected cleanups, authentication, close); a booted core with the heartbeat on: main, A and B initialised together, main-only bubble tool, direct reply and heartbeat, release of A alone, board-only `taskSessions.create` and its taskId/brief boundaries (S04: `{taskId, brief}`, any cwd ignored; the world binds through a stand-in board port) | S03-1…3, S03 service/system EP/BVA/DT/ST, S03/S04 system EP/BVA | 25 |
| [retire-reminders.test.mjs](retire-reminders.test.mjs) | — | F01 (DESIGN §41.3): the old reminders.json is never touched (traced) across startup, due time, crash restore and direct replies; no Fishball reminder timer, tool or wake source; restored stamped occurrences dropped, native schedules kept (queue-level rows: wake-queue.test.mjs "F01: …") | F01-1…3 | 4 |
| [private-skill-roles.test.mjs](private-skill-roles.test.mjs) | [skills/](<skills/README.md>) | K01 (DESIGN §41.3): private skill writes stay on main. In process over the skills harness (real registry, tools, prompt, S02 guard, S03 identities): entry TypeErrors and one disposer, role declarations and sections, main create seen by tasks A and B, task write attempts (undeclared, UNKNOWN_TOOL, main's definitions refused not-manager, zero invalidations), update/reload/remove freshness, S02 negatives, not-own-scope (other task, look-alike, foreign id), disposal, main regression | K01-ENTRY, K01-DECL, K01-1…3, K01-S02, K01-SCOPE, K01-DISPOSE, K01-MAIN | 9 |
| [private-skill-roles-system.test.mjs](private-skill-roles-system.test.mjs) | [private-skill-roles/](<private-skill-roles/world.mjs>) | K01 on a booted core: main and task Sessions from taskSessions.create; declarations per turn, step/native/held calls, the real skill registry's invalidation | K01-SYS-DECL, K01-SYS-1…3, K01-SYS-SCOPE, K01-SYS-DISPOSE | 6 |
| [own-schedules.test.mjs](own-schedules.test.mjs) | [own-schedules/](<own-schedules/names.mjs>) | F06 (DESIGN §41.3): creator-only own_schedule_* tools over DSH's real scheduler, main through its role setup and tasks through S03's task role setup (taskSessions.create): lifecycle, cross-session refusals, seeded and retargeted records, smuggled targets, stock schedule_* denied, S02 negatives, no caller, role setup and release, no service, patch and exports | F06-DECL, F06-1…4, F06-S02, F06-CALLER, F06-ROLE, F06-UNAVAIL, F06-PATCH | 15 |
| [w04-reminders.test.mjs](w04-reminders.test.mjs) | [w04/](<w04/world.mjs>) | W04: undecided-request reminders go only to the owning task, on a booted core (W03 board stand-in, task Sessions A/B, a fake target listing live requests): A reminded once on its own lane with taskId/stepId, B nothing, main only its own (unbound / Session-less task), reminder-only turn and an answered request add nothing. Unit rows: manager/pending-requests-scope.mjs | W04-SYS-1 (system), W04-1…7 (unit, manager entry) | 1 |
| [task-brief.test.mjs](task-brief.test.mjs) | [manager/task-brief-world.mjs](<manager/task-brief-world.mjs>) | S04 (DESIGN §41.1): the async first brief. `taskSessions.create({taskId, brief})` by the board only; taskId one path segment and brief a non-empty array (else TypeError, nothing created); the Session in `<home>/fishball/tasks/<taskId>` (request cwd ignored); S03 creation, then one `bindTaskSession` through the held port (refusal code, no port / no bind → task-session-unavailable, malformed / throw / reject → task-session-unbound, the Agent disposed, nothing delivered); one ordinary follow-up `fb_brief_<taskId>` as the first user message, never in the system prompt, never re-sent (later turn, compaction); create answers with the model call held; two tasks at once | S04 DT/EP/BVA/ST (one test per row, titles prefixed S04) | 12 |
| [task-model-follow.test.mjs](task-model-follow.test.mjs) | [model-follow/](<model-follow/USE-CASES.md>) | S07 (DESIGN §41.1): task sessions follow main's effective model and reasoning effort. The effective-selection decision table (unset / incomplete / unroutable → DSH's default; advertised effort exact; unadvertised effort dropped, model kept, effort as a no-effort request) on main and an idle task; first requests of main, A, B; a change with A mid-turn and B idle; overlapping saves with a slow older check; disposed, errored and cancelled tasks; steering at turn close, back-to-back turns, a change during task creation. Observed at a scripted reasoning provider | S07-1…3, S07 DT EP/DT/BVA, S07 ST | 41 |
| [t06-attachments.test.mjs](t06-attachments.test.mjs) | [t06/](<t06/world.mjs>) | T06 (carry usable attachments into the task), booted core: the task preset's rows as DSH parses them (read-only dsh-tool-fs exactly as main's, the task root, main's compaction group, nothing else; main's preset unchanged), a task scope's tools (read and read_image declared, write/edit/ask/root denials refused), the brief's real image/file/zero-byte blocks handed over verbatim, the task's first model request carrying each brief image natively, and the task following DSH's file handle to read the stored copy (read, read_image) | T06-R1, T06-R1/R2, T06-R4, T06-R1/R4 | 9 |
| [t06-owner-input.test.mjs](t06-owner-input.test.mjs) | [t06/](<t06/data.mjs>) | T06 R3: ownerInputBlocks over DSH-stored images and files in owner prompts (text+image+file, image only, file only, interleaved, zero-byte) and a card-answer wake carrying uploaded files; an image inside a card answer is not covered (text-only question-world model) | T06-R3 | 3 |
| `members.test.mjs` | [members/](<members/README.md>) | the members core depends on and bundles: manifests, patches (core carries each member's rows), DSH's inspection, pack listing, member imports | AM-* | 21 |
| `package.test.mjs` | [package/](<package/README.md>) | core's manifest, bundle patch and shipped source (static) | HOST-EP-03 and the package rows | 9 |
| `persona.test.mjs` | [persona/](<persona/README.md>) | the bold-punctuation rule against DSH's own chat markdown parser | PBR-01…06 | 27 |
| `settings.test.mjs` | [settings/](<settings/README.md>) | core's settings page (settings redesign) in a scripted DSH page: five tabs, immediate and staged saves, targets and their Connect races, the hosted Quick access URL Test and Restart needed bar, add-ons and plugins; core's Config and brand status | SET4-*, CONNECT-*, HIGHRISK-CFG-*, WAKE-SET-CFG-*, BRAND-STATUS-* | 95 |
| `native-fishball-settings.test.mjs` | [settings/](<settings/README.md>) | the page's two hosts: Settings → Fishball and Plugins → fishball-core | SET4-HOSTS-* | 6 |
| `exposure.test.mjs` | [exposure/](<exposure/README.md>) | the Quick access URL's Test route against a fake site, its offer to every target (no set_page_url) | EXPOSE-* | 37 |
| `skills.test.mjs` | [skills/](<skills/README.md>) | private Skills tools, provider and confined store | SK-UC/EP/BVA/DT/ST-* (one row per scenario, every id named) | 45 |
| `start-panels.test.mjs` | — | Fishball Start entries and workspace-files guards against real DSH | START-PANELS-DT-01 | 3 scenarios |
| `status.test.mjs` | [status/](<status/README.md>) | the status snapshot, strip line, set check, guards notice, gentle tools notice | UC-STATUS-*, F-STATUS-*, MULTI-STATUS-*, TOOLS-*, PLAT-*, HOST-DT, REM-DT | 42 |
| [ui-cua-guard.test.mjs](ui-cua-guard.test.mjs) | [ui-cua-guard/](<ui-cua-guard/README.md>) | RC4-CUA: core's patch keeps DSH's computer use off through the `ui-cua` row's config only (`{enabled:false}`, name and `disabled` as shipped), composed over DSH's shipped bundles and validated by dsh-cua's `Config`; the owner's later profile patch wins; a DSH without the Web CUA rows (or an empty list) only warns `ui-cua` not found | RC4-CUA-R1-EP-01, R2-EP-01/02, R3-DT-01…04, R4-EP-01, R4-BVA-01 | 7 |
| `wire.test.mjs` | [wire/](<wire/README.md>) | the main row in a booted standalone DSH, multiple targets, hosted lifecycle, retirement, running sessions, brand config, wake from the manager | WIRE-*, MULTI-TGT/HOST/CRED/NAME/TOOL/CONN/SVC/EVT-SYS/ASK-SYS-*, MULTI-LIFE-*, MULTI-1-FIX, SESSIONS(-WATCH), BRAND-CONFIG-*, WAKE-SYS-*, PERMISSION-NODIRECT, GUARD-*, CORE-WIRE-B1 | 128 |

## Regression rows

Each fix's rows fail on the code before it and pass now; the commands and results are in the area
READMEs: EVT-ST-02 5h–5k, MULTI-EVT-RETIRED-ST-01, RFIX-F11/F14 ([events](<events/README.md>));
LNK-FIX3-* ([link](<link/README.md>));
MULTI-1-FIX (`--against=8421cfee`, [wire](<wire/README.md>)); EFIX3-SET-MUT-01 (c4845000's chunk,
[settings](<settings/README.md>)).

## Not here

Rows that need fishball-ui (or another package) beside core are listed in each area README and run in
the integration packages: [`integration-page-stream`](<../../integration-page-stream/>),
and [`integration-release`](<../../integration-release/>). What the old `test/` tree covered,
case id by case id, is in [docs/testing/inventory/fishball-core.md](<../../../docs/testing/inventory/fishball-core.md>).
