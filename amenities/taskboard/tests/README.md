# fishball-taskboard's tests

The package's own tests (docs/testing/README.md). Run them with

```bash
npm test -w fishball-taskboard
```

| entry | area | what it covers |
|---|---|---|
| `taskboard.test.mjs` | [taskboard/cases.mjs](<taskboard/cases.mjs>) | each session's board: tools in every agent's own scope, owner routes with `?session=`, completion reviews, isolation, SSE, the Fishball manager's user-edit message and page topic |
| `judge.test.mjs` | [taskboard/judge-cases.mjs](<taskboard/judge-cases.mjs>) | the turn-end judge: eligibility, route and switches, the closed response protocol (fail closed), stop/continue, the progress guard, stop conditions, human-first races |
| `lifecycle.test.mjs` | [taskboard/lifecycle-cases.mjs](<taskboard/lifecycle-cases.mjs>) | across restarts: /goal takeover and native-goal import, legacy migration, persistence, manual mode |
| `compaction-memos.test.mjs` | per-session memos after DSH's own `/compact` | delivered once, per session, bounded whole memos |
| `view.test.mjs` | [view/](<view/USE-CASES.md>) | the Task board tab (browser half): view and edit modes, session scope, the judge panel and reviews |

The cases, their derivation and the oracle sources are in [taskboard/USE-CASES.md](<taskboard/USE-CASES.md>);
the oracle values, each with its source, are in [taskboard/constants.mjs](<taskboard/constants.mjs>).

**How it is observed.** A real standalone DSH 0.2.2-rc.3 (`fishball-test-helpers/dsh-world`) with this
package installed, the scripted model and a scripted judge ([taskboard/ext.mjs](<taskboard/ext.mjs>)), and
for Fishball rows a stand-in `fishballInstance` ([taskboard/fake-core.mjs](<taskboard/fake-core.mjs>)). One
world per entry file, one new session per case. The old in-process world (one global board, manager-only
tools, the fake core's X2 setup) and the opt-in auto-update rows (history, undo, batches) were withdrawn with
that design (2026-11-29).

## awaiting review (2026-11-29)

The awaiting-review change (a task is awaiting review or in progress, never both; only the owner's confirm makes it
done) is in both USE-CASES files under the **AR** rows. TB-MIG-AR-ST-01 boots this package at the base commit
(`OLD_PACKAGE.rev`, extracted with `git archive` into a temp folder) to store reviews of open tasks, then boots the
current one to observe the migration.

## view

The view and edit rows are unchanged (see [view/USE-CASES.md](<view/USE-CASES.md>)); the tab is now mounted
with a `sessionId`, and the auto-update rows (TBV-AUTO-*) are replaced by the session-scope, judge-panel
and review rows (TBV-S-EP-01, TBV-J-UC-01, TBV-R-UC-01). A save that was not told (`notified: false`) now
shows "Saved." (DOC §5).
