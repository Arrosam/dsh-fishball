# History-trim spike G0 (host gates)

Gates from [ARCHITECTURE.md §7](<../../../docs/design/history-trim/ARCHITECTURE.md>), run on DSH 0.2.2-rc.3.
Lab run: dev-2, evidence `/Volumes/SSD1/DSH-TestLab/evidence/dev-2/20261206T005107Z-history-trim-spike/`
(stage.json, cold.json, screenshot). Spike sessions use fishball-test-helpers' scripted model.

| Gate | Result | Finding |
|---|---|---|
| G0-1 stage cold, resume as live agent | pass | the importer's writer + `agents.resume`; resume appends `session/end-seed`; a turn runs, the model sees checkpoint + tail, not the shadowed turns |
| G0-2 successor context, turn numbering | pass, with a change | stored V4 needs turns dense from 1 and the system head inside turn 1; `Session.create` alone accepted a log the stored reader refused, and that one unreadable log made **every** content search of the profile fail. Compaction can split a turn (user shadowed, reply kept). Successor = prelude, turn 1 with an empty system head, checkpoint as append, whole carried turns renumbered from 2 (Q8: renumber). Validate with `dsh-session-format-v3-to-v4` `restoreReleasedV4Artifact` + `assertReleasedV4Relationships` before writing |
| G0-3 sidebar finds and opens an archive | **fail** | server-side search finds both archived and unarchived archives, but the Fishball child shadows DSH's `sidebar.workspaces` slot (fishball-page `SHADOWED_SLOTS`, MULTI-3) and remaps `session.search`: the owner has no session browser or content search there |
| G0-4 search route server-side; preset-scoped tools | pass | `sessionController.search` callable in-process; `dsh-tool-session-query` in a preset row resolves the profile's `sessionQuery`; same-cwd search/read verbatim, other cwd refused |
| G0-5 remove a folder, then list and index | pass | after detach + lease + `rm` of `stat().location`'s folder: `list`, `stat`, query corpus, controller list and search (index opened earlier) no longer name it; other archives still found |
| G0-6 lease | pass | second in-process writer and a resume refused (`SessionAlreadyOwnedError`); a second OS process gets `EAGAIN` on `session.lock` until release; readers unaffected; an archived session resumes but a prompt ends `blocked` with no model request |

Run locally (isolated env, see TESTING.md): `sleep 600 | node local.mjs stage <out> <home>`, then `cold`.
Lab: `node lab-patch.mjs <child cordis.patch.yml> add <phase> <out>`, `fb-env restart dev-2`, `… remove`.
