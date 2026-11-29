# fishball-core's frozen contracts (test fixture)

The connector's K3 suite cross-checks the host-only service contracts against the Fishball side's
frozen copies, which live in fishball-core's `contracts/` folder. The connector split from
fishball-core in commit `6b7c53bf`; both now live in this monorepo again (core is
`dsh-fishball/packages/core`). This fixture is the copy the connector's K3 freeze was written
against, and it is deliberately not the current core.

- Source: `packages/core/contracts` at `6b7c53bf^` (the parent of the split commit; today's path is
  `dsh-fishball/packages/core/contracts`).
- Why not the latest file: the K3 data-only freeze only admits declarations plus `constants.js`
  built from frozen data; core's newer `constants.js` (WAKE, 2026-11-21) adds a helper that
  calls `join`, so the connector's frozen reader correctly refuses it. Refresh this fixture only from
  a core commit whose contracts that reader still accepts, then re-run the connector's suites (`npm test --workspace dsh-agent-connector`, or
  `-- --test-name-pattern=<K3 case id>` for the K3 rows only).
- The old `contract/own-schema` suite moved to fishball-core's own tests
  (`dsh-fishball/packages/core/tests/contracts`); the K1/K2 "core carries no generated schema" rows
  are TODO here because that check lives there now.
