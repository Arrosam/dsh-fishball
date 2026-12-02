# Task Board v2 tests

Run the full board package with the isolated package runner:

```sh
DSH_TEST_CURRENT=0.2.2-rc.3 FBTEST_DSH_VERSION=0.2.2-rc.3 npm test -w fishball-taskboard
```

The runner creates disposable DSH homes under its temporary directory. The system cases install the board into standalone DSH and exercise the manager's tool scope, owner HTTP routes, the board view, and delivered notices. The fake Fishball core provides managed inventory, trusted events and the assignment-conditional connector cleanup boundary; no external connector or model credential is needed. Migration cases seed stopped fixture homes or boot a historical package from Git, then check the owner view and durable source preservation. The scripted UI drives published client markup and actions, not real movement or scroll/focus. Optional existing rendered regressions require Chromium; manual UI verification uses the local test environment and BrowserSkill instead.

See [case inventory](USE-CASES.md) and the [approved v2 design](../../../docs/design/taskboard-v2.md).
