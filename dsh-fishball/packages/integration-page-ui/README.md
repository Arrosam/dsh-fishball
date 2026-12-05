# fishball-integration-page-ui

Integration tests (private, never shipped) for **fishball-ui's page parts over fishball-core**:

- **message-page**: fishball-ui's `fishball-page` draws fishball-core's manager `message_user` calls as their own rows
  and folds the assistant replies behind DSH's own turn control (DESIGN §32). It also checks that the fold does not
  break DSH's chat paging or a long stream. Observed in **DSH's real web UI** in headless Chromium, over a **booted
  standalone DSH** with core installed. Core's patch inserts fishball-ui's rows, so DSH loads fishball-page from core's
  `./ui/`.
- **child-plugins**: in an instance-run child, core's patch runs fishball-ui's `fishball-child-plugins` row. Its client
  hides DSH's own install entries on the Plugins page and shows the notice (DESIGN §28 R2–R5). The mode comes from
  DSH's own composition of core's patch with launch overlays (dsh-app-boot, cordis-plugin-loader). The row's client
  runs in the scripted page after DSH's real locale runtime and the Plugins / Discover dictionaries. Its sheets are
  laid over PluginManagerPage-like markup in Chromium.

Integrates fishball-core and fishball-ui, both found by name through this package's dependencies
([tests/support/page-files.mjs](<tests/support/page-files.mjs>); fishball-shared through core's own dependency).
No folder strings are used.

## Run

**Release only** — never run it during development; see [Testing](../../../TESTING.md). From the monorepo root:

```bash
npm run test:release -- --component=dsh-fishball --only=fishball-integration-page-ui   # about 15 s per DSH
```

It also runs with the other Fishball packages in `npm run test:release -- --component=dsh-fishball`.

Rows that need Chromium skip, saying so, when no Chromium is installed (`FBTEST_CHROME` names one). CP-R2-06 needs
no browser.

## Cases

| entry | what | level |
|---|---|---|
| `message-page.test.mjs` | MSG-PAGE-ST-01…04 ([message-page/README.md](<tests/message-page/README.md>)): drafts and streaming prose never painted in an open turn, one Markdown final; Stop; reload into a new document; a delivered `message_user` send is the turn's one reply | system, real DSH page |
| `message-paging.test.mjs` | MSG-PAGING-ST-01: 40 turns, older pages prepended in order, the anchor kept within 2 px | system, real DSH page |
| `message-user-fold.test.mjs`, `message-user-ptc.test.mjs` | MSG-FOLD, MSG-PTC: legacy-transcript fold and direct / nested projection on fishball-page's client over inert host ports ([support/legacy-host.mjs](<tests/support/legacy-host.mjs>)) | integration, no browser |
| `selection-quote.test.mjs` | SELECTION-QUOTE: selection-to-quote in a booted DSH Web's Fishball conversation | system, real DSH page |
| `child-plugins.test.mjs` | CP-R2…R5 ([child-plugins/README.md](<tests/child-plugins/README.md>)) | integration (composition + scripted page + Chromium) |
| `transcript-tab.test.mjs`, `quote-host.test.mjs` | the drivers' own guards: replay only from a new document; bounded fixture IPC | unit, no browser |

## Observation

- **System rows**: `fishball-test-helpers/dsh-world` boots a real standalone DSH with the scripted model and its base
  ops (turns, held / released / stopped turns). [tests/support/world-ext.mjs](<tests/support/world-ext.mjs>) only waits
  for core's `fishballInstance`. [tests/support/page.mjs](<tests/support/page.mjs>) reads the page through DSH's public
  chat markup and fishball-page's published hooks (`<html data-fishball-page>`, `fishball-message` rows,
  `div[data-fishball-message]`); input is trusted (DevTools mouse and wheel events).
- **Child-plugins rows**: [tests/child-plugins/subject.mjs](<tests/child-plugins/subject.mjs>). The mode is not a flag:
  the row's client is put on the page exactly when DSH's loader runs the composed `fishball-child-plugins` row. "Hidden"
  means Chromium's `checkVisibility()` is false.

## DSH 0.2.2-rc.3 changes these rows absorb (test-side, not product)

- The history control now holds every state's label (Load earlier, Loading earlier, …) as spans and hides all but
  the current one. The driver reads the shown label, which still works on 0.2.2-rc.1's single label.
- An owner row's text now ends with its send time, so the rows find an owner turn by the text it starts with.
- DSH now prepends an older page by itself when wheel input reaches the history edge, as well as on a click on
  "Load earlier". `pageOnce` wheels one step at a time and clicks only when DSH waits at the top. MSG-PAGING-ST-01
  takes its anchor from the last viewport before the window grew and discounts that wheel step's own scroll.

## Not ported

- MSG-PAGE-EP-04 ("outside the Fishball page nothing changes"): it cannot be observed. fishball-page's guards keep
  DSH's web UI of a core + fishball-ui install on the manager session, and no public route shows another session there.
- CP-R2-09 "aria-label" and CP-R4-05: old todos for an accepted limit and an unspecified placement (see the mapping).
