# fishball-core tests: private Skills

Core's private Skills modules, `src/manager/skills.js` (`registerPrivateSkills(manager, {home, guard, taskArgument})`, the six
`private_skill_*` tools, the private provider and the S4 prompt section) and `src/manager/skills-store.js`
(the confined store), tested black box from S1–S8, the SK-SEAM decisions 1–4 and Fishball's answers
Q1–Q6 (docs/test-design/private-skills.md). Entry file: [skills.test.mjs](<../skills.test.mjs>), registered
once on the current DSH. Ported from the legacy `test/private-skills/` (sk-*.test.mjs and support/).

One row per distinct setup, input and expected result: a row names every requirement id whose oracle
its scenario is (`SK-UC-28-A2 SK-DT-03-R5 SK-ST-10-T4 SK-ST-10-T5 [DSH v] …`), so
`--test-name-pattern=<ID>` still selects it. `SkillsCaseHelper` ([fixtures.mjs](<fixtures.mjs>)) refuses a
scenario registered on a second row.

| area module | rows | ids |
|---|---|---|
| [catalog.mjs](<catalog.mjs>) | visibility and callers, handoff material, catalog freshness, manager lifecycle | SK-EP-19-*, SK-EP-20-02/06/08/09, SK-UC-25-*, SK-UC-28-E1, SK-UC-LIFE-M, SK-DT-01-R5, SK-DT-02-R9, SK-ST-11-T1/T3/T4, SK-ST-12-* |
| [library.mjs](<library.mjs>) | name grammar (every NAME_BVA value), document format, input shape, bypass-made entries | SK-BVA-12-01…16, SK-EP-20-10, SK-EP-21-*, SK-BVA-D/B-*, SK-DT-02-R6, SK-DT-04-* |
| [mutations.mjs](<mutations.mjs>) | publishing, conflicts and not-found, pre-commit faults, refresh failure and recovery, cancellation, concurrency | SK-UC-26/27/28-*, SK-BVA-C-03, SK-DT-02-R5/R8, SK-DT-03-*, SK-ST-09-T5, SK-ST-10-*, SK-ST-11-T6 |

K01's role split (main keeps all six, a task gets list/read only) is registered by
[private-skill-roles.test.mjs](<../private-skill-roles.test.mjs>) over this harness: `child.task(taskId)` sets up a task
Session's own scope with S03's identity, `child.taskCall` runs its definitions, `child.bindings` is the preset board
binding S02's guard reads, and `child.invalidations` counts the registry's invalidation.

## How it is observed

- [harness.mjs](<harness.mjs>): an in-process Fishball child built from the current DSH's real public
  services (Cordis, SkillRegistry, ToolsService, SystemPrompt, a read-only SandboxedFileSystem, a recording
  approval service), with core's modules imported through `fishball-test-helpers/bind`. The manager is one
  `createScope` generation; workers are other scope keys.
- Observation points: tool results, the registry per scope, tool visibility per scope, the files under a
  fixture home in the run's temp directory (fishball-test-helpers/temp-dirs), a filesystem trace
  ([fs-trace.mjs](<fs-trace.mjs>), wraps `node:fs`), and the **native oracle**
  ([native-oracle.mjs](<native-oracle.mjs>)): the current DSH's own `isSkillName` / `isModelInvocable` /
  `FileSystemSkillProvider` over one root, which defines "native-loadable".
- Scenarios ([scenarios.mjs](<scenarios.mjs>)) are registration-free; the area modules are data tables.

## Not here

- SK-UC-25-M, SK-UC-25-E2, SK-DT-09-R5 (old `todo`): their oracle is a live manager→worker delivery or the
  worker send gate, not the Skills modules. SK-UC-25-A2 is the manager reading the handoff material (no
  message is sent); the observable halves run in SK-EP-19-06 and SK-UC-25-A2.
- SK-ST-12-T4's overlay half: the hosted child's `launchOverlay` (leaves `<child home>/skills` out of the
  stock skill rows) was dsh-instance's and moved to the `dsh-fishball-instance/` component of this monorepo (6b7c53bf). Core's
  half (no worker, preset or global view gains the provider or tools) runs.
- Ids unregistered before this layout (ff092fd8) whose scenarios were then deleted as unused: SK-ST-12-T1,
  SK-ST-11-T5 and SK-UC-UI-M (the S4 section's text; only its count is still observed, in SK-UC-LIFE-M),
  SK-BVA-C-01/02, SK-EP-19-04, SK-EP-20-01, SK-EP-22-05, SK-DT-09-R8, SK-UC-26-A2/E1, SK-UC-27-A1,
  SK-ST-09-X1, SK-ST-10-X1, SK-DT-02-R3, SK-DT-09-R4.
