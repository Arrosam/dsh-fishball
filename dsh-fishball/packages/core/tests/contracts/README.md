# fishball-core tests: contracts

Core's own published contracts (`contracts/`: `constants.js` and the `.d.ts` files; K3a), checked
against the connector's published K1 / K2 modules, vendored as fishball-test-helpers/connector-contract
since the connector left this repository (6b7c53bf), and against the current DSH's own credentials and
storage grammars. Ported from test/v3/contract/k3a-core-seams and test/v3/contract/own-schema.

| ids | file | what |
|---|---|---|
| K3a-ARCH, K3a-MCP, K3a-LINK, K3a-DECL, K3a-HOST, K3a-CONNECT, K3a-UI | k3a-cases.mjs | core's copies against an independent value as one table (`MIRRORS`, one row per constant group: K1/K2, LINK, HOSTED_IMPORT, Connect's values), the copied grammars (`GRAMMARS`, BVA verdicts), declared unions equal the constants, the hosted names against DSH's credential grammar, Connect's declarations, the fishballInstance.ui seam declarations |
| K3a-MULTI-* | targets-cases.mjs (+ targets-rules.mjs, targets-constants.mjs) | MULTI-0's TARGETS and SEAM_TARGETS: ids, credential names, tuple keys, tool names, duplicate names (README Examples), storage names |
| K3a-MULTI-SEC-* | multi-security-cases.mjs | the review amendments stated in the public freeze (binding, selectors, description framing); SEC-BVA's formatter samples run in K3a-MULTI-EP-06's row |
| K3a-ASK | managed-ask-cases.mjs | NO-DIRECT-TO-USER: the exported question types, APPROVAL, the frame's card type |
| K3a-TASKSTART-* | task-start-cases.mjs | required task start: TASK_START (the guarded tool session_start; no WATCHDOG export since its removal, PS1-ADVISOR; frozen taskId / stepId, shared refusals and which is retryable, stop-then-release cleanup); fishballInstance.taskPort and FishballTaskPort's check / attach declarations |
| K3a-TASKTOOL-* | task-tool-cases.mjs | bound task ids (S02): TASK_TOOL (frozen; argument taskId; refusals task-id-required / task-not-owned), the TaskToolRefusalCode union equal to its refusal values, fishballInstance.taskTools optional with register(tools, definition) returning a dispose |
| OWN-ARCH | own-schema-cases.mjs | F-OWN-SCHEMA: no generated schema (also K3a-MCP's row); core's runtime code imports nothing of the DSH side and no other package's folder |

Shared lookups and helpers (`pick`, `sameSet`, `both`, `sdkCase`) live in surface.mjs; the case modules only register.
A value checked once is not checked again from another constant: the parent-owned names are K3a-HOST
names' row, `TARGETS.credentials.bindingField` is K3a-MULTI-EP-01's.

Level: unit. Declarations are read as text (`declarations.mjs`, `contracts.mjs`: the old K3 reader,
ported without its K3-only data-only rows). No DSH is booted. Retired: the rows that read
packages/dsh-instance (K3a-HOST instance copy, K3a-TARGET), the todo rows whose behaviour is another
area's or another package's, the old OWN-ARCH check of every Fishball package's folder (each
package checks its own; the cross-package part is an integration row), and the parts about what
NO-DIRECT-TO-USER part 2 removed: K3a-MULTI-EP-03's `approval` key kind and K3a-MULTI-DT-04's `local`
origin (both read `undefined` from TARGETS; DT-03 still covers every remaining kind × target × epoch).
