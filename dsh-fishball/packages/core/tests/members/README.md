# fishball-core tests: members (AM-*)

The packages fishball-core depends on and bundles since the owner's decision of 2026-12-05 (quoted in
[constants.mjs](<constants.mjs>)): fishball-heartbeat, fishball-taskboard and fishball-consultant, each its own
package and DSH bundle at 1.2.0-alpha.1, plus their library fishball-shared. Core's own cordis.patch.yml
inserts every member row with its id unchanged; a member installed alone uses its own patch. Ported from the
deleted fishball-amenities' `tests/packages` (the umbrella's side is now core's). Entry
[../members.test.mjs](<../members.test.mjs>); rows in [cases.mjs](<cases.mjs>).

**Roster.** [../support/members.mjs](<../support/members.mjs>), written from the requirements and never read
from a manifest or patch. `MemberContract.expectedRows()` is the one row a member inserts; `ConsultantContract`
adds its agent preset (config.id and the nested advisor are compared). Every member has browser code now
(fishball-heartbeat got its own settings client).

**How it is observed.** Members and the library are core's dependencies, reached by name. Manifests are read as
JSON; each `dsh.bundle.patch` is parsed by the current DSH's `loadOverlayPatches` (fishball-test-helpers
`DshPatchHelper`); DSH's own `PluginManager.inspect` checks each member folder offline
(support/core-static.mjs `dshInspect`); shipped files are `npm pack --dry-run --json` (support/pack.mjs); the
import specifiers of each member's SHIPPED JS use core-static's specifier pattern.

| id | rows |
|---|---|
| AM-EP-01 | each member: DSH's inspection accepts it on its own as bundle name@1.2.0-alpha.1 (exact version: AM-BVA-01) |
| AM-DT-01 | dsh.client (web), exports ./client and a shipped client.js on every member (browser code); none on fishball-shared |
| AM-EP-02 | each member's own patch inserts exactly its expected rows and no entry for `goal-round-driver` or `ui-goal` |
| AM-DT-02 | core's patch carries every row a member's own patch inserts, unchanged |
| AM-EP-03 | core's patch inserts its own former rows plus the member rows, each once and nothing else; its other (guard, policy, Preview Notice) entries keep their ids and order; no native Goal entry |
| AM-EP-04 | core depends on every member and fishball-shared, every member on fishball-shared, each at exactly core's version 1.2.0-alpha.1 and bundled once; core's dependencies are exactly those plus @modelcontextprotocol/client 2.4.0, all bundled; fishball-mail-triage and fishball-amenities in no field |
| AM-EP-06 | core's own packed files hold no member folder |
| AM-EP-08 | fishball-shared exports ./instance-follower and ./ui-seam |
| AM-SC-01…03 | a member's shipped code: no import leaves its root, none imports another member (nor does its manifest name one), each imports fishball-shared/instance-follower |
