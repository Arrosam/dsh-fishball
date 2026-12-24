# fishball-ui

Every change Fishball makes to DSH's own UI inside a Fishball DSH: the Fishball page, the sidebar's DSH
targets with their pairing and running sessions, the permission and question cards, the sidebar brand row,
the two settings entries, the Fishball Recommended tab (standalone) and the instance-run child's
Plugins page notice. Version `1.0.0-alpha.1`, private.

fishball-ui is **its own package** (`packages/core/ui/package.json`, name `fishball-ui`) nested in
fishball-core's folder. It is not published on its own: it ships inside fishball-core's tarball (core's
`files` lists `ui/` and excludes `ui/tests/`), and it has no `cordis.patch.yml` of its own: its rows
are in [core's patch](<../cordis.patch.yml>) (see [fishball-core](<../README.md>)). It reads core only
through core's published routes and services by the names in `fishball-shared/ui-seam`, never through
an import, and depends on no DSH-side package.

The guard override notice was removed by user decision. Other status and pairing notices remain.

## What it does

- **Node row** `fishball-ui` (`index.js`): serves the sidebar
  targets drawn from core's `fishballStatus` (`/api/fishball/strip`), and registers that view as the
  `strip` topic of core's one page stream (DESIGN §34), bound through fishball-shared's `FISHBALL_HOST`.
- **Restated constants**: the browser files are classic scripts that can import no package module, so
  the values they share with other packages (fishball-shared's seam words, core's notice sources and
  answer envelope, the amenities' notice senders, fishball-page's page marks, the connector's frame-ready
  message) are restated, each with a comment naming its owner; the root
  `tests/client-constants-parity.test.mjs` checks every copy against its owner.
- **Browser half** (`client.js` and its flat chunks, each run as its own part; a chunk that fails to
  load loses only its part):
  - `client.entries.js`: the Fishball page's "Fishball settings" and "DSH settings" entries and the
    `view=settings` continuation;
  - `client.asks.js` (with `client.asks-model.js`, `client.asks-deck.js`, `client.asks-card.js`,
    `client.asks-resources.js`, `client.asks-motion.js`, `client.asks-style.js`): the viewer-scoped ask
    deck (`conversation.input.dock`), answered through core's `/api/fishball/asks/answer`. `viewerOf`
    resolves main's session to all cards/rows across Projects, a Project session to its own-plus-
    descendants subtree from the frame's `viewers`/`projects`/`projectSessions` mapping, and task/
    unknown sessions to no deck; each entry is keyed to its issuer round and per-viewing-session state
    (drafts, pending post, closed decks, live frame) is kept apart;
  - `client.strip.js`: the DSH targets in the sidebar, one line until opened, then each target collapsed until the owner expands it: its running
    managed sessions, its inline details, Connect / Cancel / Retry and its pairing choices;
  - `client.brand.js`: Fishball's logo, wordmark and state in DSH's sidebar brand row; the wide brand
    button opens the one manager session (LOGO-BUTTON);
  - One EventSource for the page (core's `/api/fishball/page/events`), demultiplexed by topic; other
    browser code (fishball-taskboard's tab) subscribes through the client service `fishballPageStream`.
- **`fishball-page/`**: the Fishball page itself: the shortcut and launcher guards, the narrow 44px
  bottom bar, the `message_user` rows (DESIGN §32: assistant replies are folded, only `message_user`
  messages stay in view) and the reply avatar/name seat. It renders Fishball's existing conversation
  styling and owner rows (DSH already draws owner rows bubble-only; the page adds no user avatar/name/
  label) for main and for an approved Project conversation (PS1/CUI2): the Project conversation is
  marked `data-fishball-project-view`, its avatar seat draws the Project's current built-in SVG icon
  and its sender name is the live `Project.name` synced from board frames via `syncProjects`; it
  fetches that session's direct-reply boundary from `GET /api/fishball/session?sessionId=<id>` and is
  opened only through `fishballPageView.openProjectSession({projectId, sessionId})` (verified
  taskboard `project-session` lookup, reserved Project-session prefix, listed session id, rollback on
  refusal). Approved task views keep DSH's native conversation presentation and have no deck; the
  board tab/header entry remain main-only. Owner rows stay bubble-only in both main and Project
  conversations (W13 regression test `CUI2-OWNER-BUBBLE-ONLY-01`).
- **`fishball-recommend-plugins/`** (standalone only): the **Fishball Recommended** tab on DSH's Plugins
  page and its `GET /api/fishball/recommended` (data: fishball-shared's `recommended`, which core's persona
  reads too).
- **`fishball-child-plugins/`** (instance-run child only): hides DSH's own install entries on the child's
  Plugins page and says plugins are installed from the main DSH (DESIGN §28).

Which of the last two runs, and whether any of fishball-ui runs, is decided by core's patch.

## Structure

| path | what |
|---|---|
| `package.json` | manifest: exports `.`, `./client`, `./core-missing`; `dsh.client` web; no `dsh.bundle` |
| `index.js` | the Node row |
| `client.js` | the browser entry: loads the parts, the shared kit (styles, page stream, `fishballPageStream`) |
| `client.{entries,asks,strip,brand}.js` | the browser parts (flat chunks: DSH serves only `client.<name>.js` siblings) |
| `src/constants.js` | fishball-ui's own values |
| `src/status/` | the sidebar targets' view model, its copy and route |
| `src/pairing/` | a target's pairing view model and its copy |
| `src/stream.js` | the live view route helper |
| `src/view-line.js` | `viewLine`: one immutable line of plain text in a view |
| `src/core-missing.js` | a dormant row that would log `fishball-core-missing` (exported as `./core-missing`; no patch row inserts it, and fishball-ui never runs without core) |
| `client.asks-{card,deck,model,motion,resources,style}.js` | the viewer-scoped deck parts (model `viewerOf`/`entriesOf`/`roundsOf`, per-conversation deck controller, card/row rendering) |
| `fishball-page/`, `fishball-recommend-plugins/`, `fishball-child-plugins/` | sub-packages, each with `index.js` and `client.js`; `fishball-page/client.js` renders main and approved Project conversations, task-session views, and exposes `openTask`/`openProjectSession`/`syncProjects` |
| `assets/` | the plugin icon |
| `tests/` | fishball-ui's own tests (not shipped) |

## Testing

```bash
node scripts/test.mjs fishball-ui                        # every entry file, current DSH
node scripts/test.mjs fishball-ui --file=model-dialog    # one entry file
node scripts/test.mjs fishball-ui -- --test-name-pattern='HEALTH|TIME'
node scripts/test.mjs fishball-ui --against=<git-ref>    # today's tests on fishball-ui's code at <ref>
```

fishball-core's tests never run fishball-ui's and the reverse. Nothing of core runs in these tests: what
core would serve is scripted. Entry files (the [test index](<tests/README.md>) has the case-id prefixes
and counts):

| entry | what it covers |
|---|---|
| `brand.test.mjs` | the sidebar brand row, its states, the manager-session button, the reply avatar |
| `connections.test.mjs` | the page's one live connection, whatever readers are mounted |
| `contrast.test.mjs` | WCAG contrast of the question deck's pile count; DSH tokens only |
| `targets-one-line.test.mjs` | the DSH targets as one line: what it says, opening and folding, the rail, the room it leaves the Projects |
| `model-dialog.test.mjs` | absence of the retired model dialog, the sidebar DSH targets, ask-card sources, running sessions |
| `question-deck.test.mjs` | the question deck: pile, window, hit area, a send from DSH's own composer captured as the expanded card's answer and posted at once, option picks and the pick tooltip, images |
| `package.test.mjs` | the manifests and shipped files, the part loader, fishball-page's navigation and narrow bar |
| `page.test.mjs` | fishball-page's LITE guards in a real browser |
| `pairing.test.mjs` | the pairing view model |
| `recommended.test.mjs` | the Fishball Recommended tab |
| `stream.test.mjs` | stream health of the ask cards, ask-card time locale |
| `cui1-viewer-scope.test.mjs` | CUI1 Q10 viewer-scope model in Node: `viewerOf` decision table (main all, Project subtree, task/unknown none), card/round filtering, review/feedback row scoping |
| `cui1-project-deck.test.mjs` | CUI1 Project conversation deck and Q10 scoped cards/rows/answers |
| `cui2-project-conversation.test.mjs` | CUI2 Project conversation presentation, `openProjectSession`/`syncProjects`, six Project icons, live rename/icon, and W13 owner-row bubble-only regression (`CUI2-OWNER-BUBBLE-ONLY-01`) |

Rows that need fishball-core (or fishball-taskboard) beside fishball-ui run in the integration packages
before a release: [`integration-page-stream`](<../../integration-page-stream/>) (the page stream with
core and fishball-taskboard) and [`integration-release`](<../../integration-release/>) (package
boundaries, the release folder). The guard rows observed with fishball-ui present are core's
([tests/guards/README.md](<tests/guards/README.md>)). Rules and runner:
[docs/testing/README.md](<../../../docs/testing/README.md>).
