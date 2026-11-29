# fishball-taskboard

A task board and memo pad for **every DSH session**, and the **turn-end judge** that keeps a session
working through its own board. It takes over DSH's native `/goal`. It works in any DSH; Fishball is
optional. See [the contract](<../../dsh-fishball/docs/plugins/fishball-taskboard.md>) and the approved
[design](<../../dsh-fishball/docs/proposals/general-taskboard/README.md>).
Version `1.0.0-alpha.1`, DSH `>=0.2.1-rc.5` (automation verified on 0.2.2-rc.3 only; other versions run the board manual-only).

## What it does

- **One board per session** (domain `taskboard_sessions`): tasks with subtasks, status and progress,
  memos, and completion reviews. A done or 100% from any write is a review only the owner confirms:
  the task is `awaiting_review` (one status, one chip) until the owner confirms it (done) or it is
  rejected (back to its earlier status and progress).
- **Tools in every agent's scope**: `taskboard_read`, `taskboard_add`, `taskboard_update`,
  `taskboard_memo`, `taskboard_resolve_review` (withdraw only), each on its own session's board.
- **Task board tab** (`client.js`): the board of the session it is in, editable; the Turn-end judge
  screen (switches, model, privacy note, pause/resume, reviews).
- **Turn-end judge**: one tool-less judgment per eligible turn end; patches the board and may wake the
  same session with a whitelisted continuation. Fail-closed; pauses after 3 judgments without
  verifiable progress and on any human input, wait, error or quota.
- **/goal takeover**: the bundle patch disables DSH's goal round driver and Goal bar; `/goal` and the
  goal tools are shadowed in every agent.
- **Compaction reminder**: a session's first request after a successful compaction gets its memos.
- **Fishball** (optional): the manager's board on core's page stream; a save of it wakes Fishball; open
  question cards count as waiting. The old Fishball board migrates only to the verified manager session.

Install it on its own, or with the other amenities through the
[`fishball-amenities`](<../fishball-amenities/README.md>) umbrella.

## Structure

| path | what |
|---|---|
| `package.json`, `cordis.patch.yml` | manifest (`dsh.client` web) and the patch inserting row `fishball-taskboard` and disabling the native Goal driver and bar |
| `index.js` | the row: store, routes, per-agent scopes, the automation, the Fishball topic |
| `client.js` | the Task board tab (browser half) |
| `src/board.js` | the board's pure rules |
| `src/store.js` | the per-session storage domain |
| `src/tools.js`, `src/reviews.js` | the model tools; completion reviews |
| `src/routes.js`, `src/message.js` | the UI routes; the Fishball wake message |
| `src/automation.js` | the turn-end judge and continuation, with the human-first fences |
| `src/judge-protocol.js`, `src/judge-model.js`, `src/judge-constants.js` | the closed protocol; the model port; its values |
| `src/turns.js`, `src/progress.js` | what a turn's events prove; the no-progress counter |
| `src/takeover.js`, `src/migration.js` | the /goal takeover and the gates; the legacy and goal imports |
| `src/reminder.js`, `src/guide.js`, `src/constants.js` | the compaction reminder; the prompt guide; the values |
| `assets/`, `tests/` | the icon; its own tests (not shipped) |

## Testing

```bash
npm test -w fishball-taskboard
```

Rules and runner: [docs/testing/README.md](<../../dsh-fishball/docs/testing/README.md>).
